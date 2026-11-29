/**
 * Worktree 路径与分支名的前端侧规则。
 *
 * 这些规则是"尽早给出可读提示"用的，真正的判定仍以 Rust 端为准：
 * 后端拿到的一定是最终事实，前端不做任何越权假设。
 */

import type { WorktreeInfo } from '@/api/types';

/** 把分支名压成目录名：feature/ui → feature-ui。 */
export function branchToDirName(branch: string): string {
  const sanitized = branch
    .trim()
    .replace(/[\\/]+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return sanitized || 'worktree';
}

function splitParent(path: string): { parent: string; separator: string } {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  if (slash < 0) {
    return { parent: '', separator: '/' };
  }
  if (slash === 0) {
    return { parent: path.slice(0, 1), separator: '/' };
  }
  return {
    parent: path.slice(0, slash),
    separator: path[slash] === '\\' ? '\\' : '/',
  };
}

/**
 * 推荐路径：与仓库目录同级，形如 `~/codes/YuAnBonsai-feature-ui`。
 * 只做推导，用户可以随意改；后端会校验父目录存在且目标目录尚未被占用。
 */
export function deriveWorktreeTarget(repoPath: string, branch: string): string {
  const name = repoPath.split(/[\\/]/).filter(Boolean).pop() ?? 'repo';
  const { parent, separator } = splitParent(repoPath);
  const dirName = `${name}-${branchToDirName(branch)}`;
  return parent ? `${parent}${separator}${dirName}` : dirName;
}

/** 后端要求绝对路径（Unix 以 / 开头，Windows 允许盘符或 UNC）。 */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

/** 7 位小写字母 + 数字，用于游离头工作区的默认目录名。 */
export function randomSuffix(length = 7): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  for (let index = 0; index < length; index += 1) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return suffix;
}

/** 游离头工作区的推荐路径：`{项目名}-{7 位随机}`。 */
export function deriveDetachedTarget(repoPath: string): string {
  const name = repoPath.split(/[\\/]/).filter(Boolean).pop() ?? 'repo';
  const { parent, separator } = splitParent(repoPath);
  const dirName = `${name}-${randomSuffix()}`;
  return parent ? `${parent}${separator}${dirName}` : dirName;
}

/** 分支名错误对应的 i18n key；合法时返回 null。规则对齐 `git check-ref-format --branch`。 */
export type BranchNameError =
  | 'branch.nameError.empty'
  | 'branch.nameError.dash'
  | 'branch.nameError.space'
  | 'branch.nameError.chars'
  | 'branch.nameError.slash'
  | 'branch.nameError.dot'
  | 'branch.nameError.lock'
  | 'branch.nameError.dots'
  | 'branch.nameError.at'
  | 'branch.nameError.reserved';

export function branchNameError(raw: string): BranchNameError | null {
  const name = raw.trim();
  if (!name) return 'branch.nameError.empty';
  if (name.startsWith('-')) return 'branch.nameError.dash';
  if (/\s/.test(name)) return 'branch.nameError.space';
  if (name === '@' || name === 'HEAD') return 'branch.nameError.reserved';
  if (name.endsWith('.')) return 'branch.nameError.dot';
  if (name.endsWith('.lock')) return 'branch.nameError.lock';
  if (name.startsWith('/') || name.endsWith('/') || name.includes('//')) {
    return 'branch.nameError.slash';
  }
  if (name.includes('@{')) return 'branch.nameError.at';
  if (/[~^:?*\[\]\\]/.test(name)) return 'branch.nameError.chars';
  if (name.split('/').some((part) => part.length === 0 || part.startsWith('.'))) {
    return 'branch.nameError.dot';
  }
  if (name.includes('..')) return 'branch.nameError.dots';
  return null;
}

/** 主工作区固定第一，其余按创建时间升序（createdAt 缺失时按路径兜底保证稳定）。 */
export function sortWorktrees(worktrees: WorktreeInfo[]): WorktreeInfo[] {
  return [...worktrees].sort((left, right) => {
    if (left.isMain !== right.isMain) return left.isMain ? -1 : 1;
    const delta = (left.createdAt || 0) - (right.createdAt || 0);
    if (delta !== 0) return delta;
    return left.path.localeCompare(right.path);
  });
}
