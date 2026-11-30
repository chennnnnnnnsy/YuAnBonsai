#!/usr/bin/env node
// 配置驱动的 GitHub 发布脚本。
//
// 用法：
//   node release-config/release.mjs [--config release-config/release.json] [--dry-run] [--skip-build]
//                            [--local-only] [--ci] [--allow-dirty] [--sync-version]
//
// 配置说明见 release-config/README.md 与 docs/dev-guide.md「发布」。

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------- CLI

function parseArgs(argv) {
  const opts = {
    config: 'release-config/release.json',
    dryRun: false,
    skipBuild: false,
    localOnly: false,
    ci: false,
    allowDirty: false,
    syncVersion: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--config':
        opts.config = argv[++i];
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--skip-build':
        opts.skipBuild = true;
        break;
      case '--local-only':
        opts.localOnly = true;
        break;
      case '--ci':
        opts.ci = true;
        break;
      case '--allow-dirty':
        opts.allowDirty = true;
        break;
      case '--sync-version':
        opts.syncVersion = true;
        break;
      case '-h':
      case '--help':
        printHelp();
        process.exit(0);
        break;
      default:
        fail(`未知参数：${arg}`);
    }
  }
  return opts;
}

function printHelp() {
  console.log(`YuAnBonsai 发布脚本

  --config <path>    配置文件，默认 release-config/release.json
  --dry-run          只校验并打印将要执行的命令，不改动远端
  --skip-build       跳过构建，直接使用已有产物
  --local-only       只处理 mode=local 的平台（macOS），不触发 CI
  --ci               触发 release.yml 并等待四个平台完成
  --allow-dirty      允许工作区有未提交改动（不建议）
  --sync-version     按配置把版本号写回 package.json / tauri.conf.json / Cargo.toml 后退出
`);
}

// ---------------------------------------------------------------- 输出

const color = process.stdout.isTTY
  ? {
      dim: (s) => `\u001b[2m${s}\u001b[0m`,
      red: (s) => `\u001b[31m${s}\u001b[0m`,
      green: (s) => `\u001b[32m${s}\u001b[0m`,
      yellow: (s) => `\u001b[33m${s}\u001b[0m`,
      bold: (s) => `\u001b[1m${s}\u001b[0m`,
    }
  : { dim: (s) => s, red: (s) => s, green: (s) => s, yellow: (s) => s, bold: (s) => s };

const step = (title) => console.log(`\n${color.bold(`▸ ${title}`)}`);
const info = (msg) => console.log(`  ${msg}`);
const warn = (msg) => console.log(`  ${color.yellow('!')} ${msg}`);
const ok = (msg) => console.log(`  ${color.green('✓')} ${msg}`);

function fail(msg) {
  console.error(`\n${color.red('✗')} ${msg}`);
  process.exit(1);
}

// ---------------------------------------------------------------- 进程

function run(cmd, args, { capture = false, allowFail = false, cwd = ROOT } = {}) {
  if (DRY_RUN) {
    console.log(color.dim(`  $ ${[cmd, ...args].join(' ')}`));
    return { status: 0, stdout: '', stderr: '' };
  }
  const result = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
    env: process.env,
  });
  if (result.error) {
    if (allowFail) return { status: 1, stdout: '', stderr: String(result.error) };
    fail(`${cmd} 执行失败：${result.error.message}`);
  }
  if (result.status !== 0 && !allowFail) {
    const detail = capture ? (result.stderr || result.stdout || '').trim() : '';
    fail(`${[cmd, ...args].join(' ')} 失败（exit ${result.status}）${detail ? `\n${detail}` : ''}`);
  }
  return {
    status: result.status ?? 1,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  };
}

function capture(cmd, args, opts = {}) {
  return run(cmd, args, { ...opts, capture: true });
}

// ---------------------------------------------------------------- 配置

function readJson(file) {
  if (!existsSync(file)) fail(`找不到配置文件 ${path.relative(ROOT, file)}（参考 release-config/README.md 的字段说明创建）`);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`配置文件不是合法 JSON：${error.message}`);
  }
}

function loadConfig(file) {
  const config = readJson(file);
  const problems = [];
  if (!/^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(config.tag ?? '')) {
    problems.push('tag 需形如 v1.2.3（可带 -rc.1）');
  }
  if (!config.name) problems.push('缺少 name');
  if (config.version && config.version !== config.tag.replace(/^v/, '')) {
    problems.push(`version（${config.version}）与 tag（${config.tag}）不一致`);
  }
  if (!config.notes?.zh || !config.notes?.en) problems.push('notes.zh / notes.en 均需提供');
  if (!config.build || typeof config.build !== 'object' || Object.keys(config.build).length === 0) {
    problems.push('build 至少包含一个平台');
  }
  for (const [platform, spec] of Object.entries(config.build ?? {})) {
    if (!['local', 'ci'].includes(spec.mode)) problems.push(`build.${platform}.mode 只能是 local 或 ci`);
    if (spec.mode === 'local' && !spec.target) problems.push(`build.${platform}.target 不能为空`);
  }
  if (problems.length > 0) fail(`配置有问题：\n  - ${problems.join('\n  - ')}`);
  return config;
}

function readVersions() {
  const pkg = readJson(path.join(ROOT, 'package.json'));
  const tauri = readJson(path.join(ROOT, 'src-tauri', 'tauri.conf.json'));
  const cargo = readFileSync(path.join(ROOT, 'src-tauri', 'Cargo.toml'), 'utf8');
  const cargoVersion = cargo.match(/^\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m)?.[1];
  return { package: pkg.version, tauri: tauri.version, cargo: cargoVersion, identifier: tauri.identifier };
}


function syncVersions(config) {
  const target = config.version ?? config.tag.replace(/^v/, '');
  step(`同步版本号到 ${target}`);

  const pkgFile = path.join(ROOT, 'package.json');
  const pkg = readJson(pkgFile);
  const tauriFile = path.join(ROOT, 'src-tauri', 'tauri.conf.json');
  const tauri = readJson(tauriFile);
  const cargoFile = path.join(ROOT, 'src-tauri', 'Cargo.toml');
  const cargo = readFileSync(cargoFile, 'utf8');
  const cargoMatch = cargo.match(/^(\[package\][\s\S]*?^version\s*=\s*")([^"]+)(")/m);

  const changes = [];
  if (pkg.version !== target) changes.push(['package.json', pkg.version, target]);
  if (tauri.version !== target) changes.push(['src-tauri/tauri.conf.json', tauri.version, target]);
  if (!cargoMatch) fail('没在 src-tauri/Cargo.toml 的 [package] 段找到 version');
  if (cargoMatch[2] !== target) changes.push(['src-tauri/Cargo.toml', cargoMatch[2], target]);

  if (changes.length === 0) {
    ok(`三处版本号已经是 ${target}`);
    return;
  }
  for (const [file, from, to] of changes) info(`${file}：${from} → ${to}`);
  if (DRY_RUN) {
    info('dry-run：未写入文件');
    return;
  }

  pkg.version = target;
  writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  tauri.version = target;
  writeFileSync(tauriFile, `${JSON.stringify(tauri, null, 2)}\n`, 'utf8');
  writeFileSync(cargoFile, cargo.replace(cargoMatch[0], `${cargoMatch[1]}${target}${cargoMatch[3]}`), 'utf8');
  ok('已写回文件，请提交后再执行发布（tag 需要指向包含这些改动的提交）');
}

// ---------------------------------------------------------------- 预检

function preflight(config, opts) {
  step('预检');

  if (!existsSync(path.join(ROOT, '.git'))) fail('当前目录不是 git 仓库');
  const dirty = capture('git', ['status', '--porcelain']).stdout;
  if (dirty) {
    if (opts.allowDirty) warn(`工作区有未提交改动（已用 --allow-dirty 忽略）：\n${dirty}`);
    else fail(`工作区有未提交改动，请先提交：\n${dirty}`);
  } else ok('工作区干净');

  const branch = capture('git', ['branch', '--show-current']).stdout;
  if (branch && branch !== 'main') warn(`当前分支是 ${branch}，不是 main`);

  const auth = capture('gh', ['auth', 'status'], { allowFail: true });
  if (auth.status !== 0) fail('gh 未登录，先执行 `gh auth login`');
  ok('gh 已登录');

  const versions = readVersions();
  const expected = config.tag.replace(/^v/, '');
  const mismatches = [];
  if (versions.package !== expected) mismatches.push(`package.json=${versions.package}`);
  if (versions.tauri !== expected) mismatches.push(`tauri.conf.json=${versions.tauri}`);
  if (versions.cargo !== expected) mismatches.push(`Cargo.toml=${versions.cargo}`);
  if (mismatches.length > 0) {
    fail(
      `版本号与 tag ${config.tag} 不一致：${mismatches.join('，')}（期望 ${expected}）\n` +
        `  可先运行 node release-config/release.mjs --sync-version 自动写回这三处`,
    );
  }
  ok(`三处版本号一致：${expected}`);

  const notes = {};
  for (const [lang, relative] of Object.entries(config.notes)) {
    const file = path.resolve(ROOT, relative);
    if (!existsSync(file)) fail(`notes 文件不存在：${relative}`);
    const text = readFileSync(file, 'utf8').trim();
    if (!text) fail(`notes 文件为空：${relative}`);
    notes[lang] = text;
  }
  ok(`发布说明就绪：${Object.values(config.notes).join(' / ')}`);

  const version = expected.replace(/\./g, '\\.');
  const versionPattern = new RegExp(`v?${version}`);
  for (const [platform, list] of Object.entries(config.assets ?? {})) {
    for (const relative of list) {
      const name = path.basename(relative);
      if (/\d+\.\d+\.\d+/.test(name) && !versionPattern.test(name)) {
        warn(`资产文件名里的版本号可能不是 ${expected}：${name}（${platform}）`);
      }
    }
  }

  return { versions, notes };
}

// ---------------------------------------------------------------- 构建

function platformAssets(config, platform) {
  return (config.assets?.[platform] ?? []).map((item) => path.resolve(ROOT, item));
}

/**
 * 用 hdiutil 生成 DMG：目录里放 .app 和指向 /Applications 的软链。
 * 不走 AppleScript，因此不依赖 Finder 是否可用（避免 -1712 超时）。
 */
function createDmg(appPath, dmgPath) {
  const stage = mkdtempSync(path.join(tmpdir(), 'yuanbonsai-dmg-'));
  try {
    cpSync(appPath, path.join(stage, path.basename(appPath)), { recursive: true });
    symlinkSync('/Applications', path.join(stage, 'Applications'));
    rmSync(dmgPath, { force: true });
    mkdirSync(path.dirname(dmgPath), { recursive: true });
    run('hdiutil', [
      'create',
      '-volname',
      'YuAnBonsai',
      '-srcfolder',
      stage,
      '-ov',
      '-format',
      'UDZO',
      dmgPath,
    ]);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function buildLocal(config, opts) {
  const entries = Object.entries(config.build).filter(([, spec]) => spec.mode === 'local');
  if (entries.length === 0) {
    info('没有 mode=local 的平台，跳过本机构建');
    return [];
  }
  if (opts.skipBuild) {
    info('--skip-build：跳过构建，直接校验已有产物');
  }

  const built = [];
  for (const [platform, spec] of entries) {
    step(`构建 ${platform}（${spec.target}）`);
    if (!opts.skipBuild) {
      run('rustup', ['target', 'add', spec.target], { allowFail: true });
      const wanted = (spec.bundles ?? 'dmg,app')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
      const wantsDmg = wanted.includes('dmg');
      // Tauri 自带的 dmg 打包会用 AppleScript 让 Finder 排版，锁屏或 Finder 忙时会
      // 报 -1712（AppleEvent 超时）。这里只让 Tauri 出 .app，DMG 用 hdiutil 自己封。
      const tauriBundles = wantsDmg
        ? wanted.filter((item) => item !== 'dmg').concat(wanted.includes('app') ? [] : ['app'])
        : wanted;
      run('pnpm', [
        'tauri',
        'build',
        '--target',
        spec.target,
        '--bundles',
        tauriBundles.join(',') || 'app',
      ]);
      if (wantsDmg && !opts.skipBuild && DRY_RUN) {
        warn('dry-run：跳过 hdiutil 封装 DMG');
      } else if (wantsDmg && !opts.skipBuild) {
        const dmgAsset = platformAssets(config, platform).find((asset) => asset.endsWith('.dmg'));
        if (!dmgAsset) {
          fail(`${platform} 需要 dmg，但 assets.${platform} 里没有 .dmg 产物路径`);
        }
        const appDir = path.join(
          ROOT,
          'src-tauri',
          'target',
          spec.target,
          'release',
          'bundle',
          'macos',
        );
        const productName = JSON.parse(
          readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'),
        ).productName;
        const apps = existsSync(appDir)
          ? readdirSync(appDir).filter(
              (name) => name.endsWith('.app') && (!productName || name === `${productName}.app`),
            )
          : [];
        if (apps.length !== 1) {
          fail(`找不到唯一的 .app（${appDir}：${apps.join(', ') || '空'}）`);
        }
        createDmg(path.join(appDir, apps[0]), dmgAsset);
      }
    }
    const assets = platformAssets(config, platform);
    if (assets.length === 0) warn(`配置里没有 assets.${platform}，无法核对产物`);
    for (const asset of assets) {
      if (!existsSync(asset)) {
        if (DRY_RUN) {
          warn(`dry-run：产物尚未构建（${path.relative(ROOT, asset)}），跳过存在性检查`);
          continue;
        }
        fail(`缺少构建产物：${path.relative(ROOT, asset)}`);
      }
      const size = statSync(asset).size;
      if (size === 0) fail(`产物为空文件：${path.relative(ROOT, asset)}`);
      ok(`${path.basename(asset)}（${(size / 1024 / 1024).toFixed(2)} MiB）`);
      built.push(asset);
    }
  }
  return built;
}

// ---------------------------------------------------------------- CI

function ensureTag(config, opts) {
  const tag = config.tag;
  const local = capture('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { allowFail: true });
  if (local.status !== 0) {
    step(`创建 tag ${tag}`);
    run('git', ['tag', '-a', tag, '-m', config.name]);
  }
  const remote = capture('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], { allowFail: true });
  if (!remote.stdout) {
    step(`推送 tag ${tag}`);
    run('git', ['push', 'origin', tag]);
    return true;
  }
  info(`远端已有 tag ${tag}`);
  return false;
}

async function runCi(config, opts) {
  const pushed = ensureTag(config, opts);
  if (DRY_RUN) {
    info(`dry-run：将触发 release.yml @ ${config.tag} 并等待完成`);
    return;
  }
  const startedAt = new Date();
  // 推 tag 会天然触发一次 push run，再 dispatch 会重复构建；只有 tag 早已存在时才手动触发。
  if (pushed) {
    info('tag 推送已触发 release.yml，等待该 run（不重复 dispatch）');
  } else {
    step(`触发 GitHub Actions（release.yml @ ${config.tag}）`);
    run('gh', ['workflow', 'run', 'release.yml', '--ref', config.tag]);
  }

  step('等待 CI 完成');
  const deadline = Date.now() + 45 * 60 * 1000;
  let runId = null;
  while (!runId) {
    if (Date.now() > deadline) fail('等待 CI 启动超时');
    const headSha = capture('git', ['rev-parse', 'HEAD']).stdout.trim();
    const listed = capture('gh', [
      'run',
      'list',
      '--workflow=release.yml',
      '--limit',
      '20',
      '--json',
      'databaseId,headBranch,headSha,createdAt,status',
    ]);
    const runs = JSON.parse(listed.stdout || '[]');
    const candidate = runs
      .filter((item) => item.headBranch === config.tag || item.headSha === headSha)
      .filter((item) => new Date(item.createdAt).getTime() >= startedAt.getTime() - 60_000)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
    if (candidate) runId = candidate.databaseId;
    else await sleep(5000);
  }
  info(`run id = ${runId}`);
  run('gh', ['run', 'watch', String(runId), '--exit-status', '--interval', '20']);
  ok('CI 完成');
}

// ---------------------------------------------------------------- 发布

function composeNotes(config, notes) {
  const parts = [notes.zh, '---', notes.en];
  if (config.draft) parts.unshift('> 草稿：以下内容尚未正式发布。', '');
  return `${parts.join('\n\n')}\n`;
}

function ensureRelease(config, bodyFile, opts) {
  if (DRY_RUN) {
    info(`dry-run：将创建或更新 Release ${config.tag}（${config.name}）`);
    return;
  }
  const existing = capture('gh', ['release', 'view', config.tag, '--json', 'tagName'], {
    allowFail: true,
  });
  if (existing.status !== 0) {
    step(`创建 Release ${config.tag}`);
    const args = ['release', 'create', config.tag, '--title', config.name, '--notes-file', bodyFile];
    if (config.draft) args.push('--draft');
    if (config.prerelease) args.push('--prerelease');
    if (config.target) args.push('--target', config.target);
    run('gh', args);
  } else {
    step(`更新 Release ${config.tag}`);
    const args = ['release', 'edit', config.tag, '--title', config.name, '--notes-file', bodyFile];
    args.push(`--draft=${config.draft ? 'true' : 'false'}`);
    args.push(`--prerelease=${config.prerelease ? 'true' : 'false'}`);
    run('gh', args);
  }
}

function upload(assets, config) {
  if (assets.length === 0) {
    info('没有需要上传的本地产物');
    return;
  }
  step(`上传 ${assets.length} 个资产`);
  run('gh', ['release', 'upload', config.tag, ...assets, '--clobber']);
}

function verify(config, opts) {
  if (DRY_RUN) {
    info('dry-run：跳过远端资产核对');
    return;
  }
  step('核对 Release');
  const view = capture('gh', [
    'release',
    'view',
    config.tag,
    '--json',
    'url,isDraft,isPrerelease,assets',
  ]);
  const release = JSON.parse(view.stdout);
  const remoteNames = new Set(release.assets.map((asset) => asset.name));

  const expected = [];
  for (const [platform, list] of Object.entries(config.assets ?? {})) {
    for (const relative of list) expected.push({ platform, name: path.basename(relative) });
  }
  const missing = expected.filter((item) => !remoteNames.has(item.name));
  if (missing.length > 0) {
    fail(
      `Release 缺少 ${missing.length} 个声明的资产：\n  - ${missing
        .map((item) => `${item.name}（${item.platform}）`)
        .join('\n  - ')}`,
    );
  }
  ok(`资产齐全：${release.assets.length} 个`);
  info(`状态：${release.isDraft ? '草稿' : '已发布'}${release.isPrerelease ? '（预发布）' : ''}`);
  info(release.url);

  const rows = release.assets.map((asset) => ({
    name: asset.name,
    size: `${(asset.size / 1024 / 1024).toFixed(2)} MiB`,
    url: asset.url,
  }));
  const width = Math.max(...rows.map((row) => row.name.length), 4);
  for (const row of rows) {
    console.log(`  ${row.name.padEnd(width)}  ${row.size.padStart(9)}  ${color.dim(row.url)}`);
  }
}

// ---------------------------------------------------------------- 主流程

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const opts = parseArgs(process.argv.slice(2));
const DRY_RUN = opts.dryRun;
const configPath = path.resolve(ROOT, opts.config);
const config = loadConfig(configPath);

console.log(color.bold(`YuAnBonsai 发布：${config.tag}（${config.name}）`));
if (DRY_RUN) console.log(color.yellow('dry-run：不会构建、不会改动远端'));

if (opts.syncVersion) {
  syncVersions(config);
  process.exit(0);
}

const { notes } = preflight(config, opts);
const bodyFile = path.join(mkdtempSync(path.join(tmpdir(), 'yuanbonsai-release-')), 'notes.md');
writeFileSync(bodyFile, composeNotes(config, notes), 'utf8');

const localAssets = buildLocal(config, opts);
if (opts.ci && !opts.localOnly) await runCi(config, opts);

ensureRelease(config, bodyFile, opts);
upload(localAssets, config);
verify(config, opts);

console.log(`\n${color.green('完成')}：${config.tag}`);
