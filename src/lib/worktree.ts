/**
 * Worktree 路径与分支名的前端侧规则。
 *
 * 这些规则是"尽早给出可读提示"用的，真正的判定仍以 Rust 端为准：
 * 后端拿到的一定是最终事实，前端不做任何越权假设。
 */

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

/** 与 Rust 端 `validate_branch_name` 对齐的轻量校验，返回错误文案或 null。 */
export function validateBranchName(name: string): string | null {
  const value = name.trim();
  if (!value) return '分支名不能为空';
  if (/\s/.test(value)) return '分支名不能包含空格';
  if (value.startsWith('-')) return '分支名不能以 - 开头';
  if (value.endsWith('/') || value.includes('//')) return '分支名不能以 / 结尾或包含 //';
  if (/[~^:?*\[\]\\]/.test(value)) return '分支名不能包含 ~ ^ : ? * [ ] \\ 等字符';
  if (value.includes('..')) return '分支名不能包含 ..';
  if (value === 'HEAD') return 'HEAD 不是可用的分支名';
  return null;
}
