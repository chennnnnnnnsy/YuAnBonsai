import type { BranchList } from '@/api/types';

/**
 * 远程分支名在 git2 里是 `origin/feature/x`（去掉 refs/remotes/ 之后）。
 * 这里集中处理「远端名 / 分支短名 / 同名本地分支」三件事，避免各组件各切一遍字符串。
 */

export function remoteNameOf(remoteBranch: string): string {
  return remoteBranch.split('/')[0] ?? 'origin';
}

export function remoteBranchShortName(remoteBranch: string): string {
  const parts = remoteBranch.split('/');
  return parts.length > 1 ? parts.slice(1).join('/') : remoteBranch;
}

export function localNameForRemote(remoteBranch: string): string {
  return remoteBranchShortName(remoteBranch);
}

export function hasLocalBranch(branches: BranchList, name: string): boolean {
  return branches.local.some((branch) => branch.name === name);
}

/** 下拉里出现的远端名（去重，按字母序）。 */
export function remoteNames(branches: BranchList): string[] {
  const names = new Set<string>();
  for (const branch of branches.remote) {
    names.add(remoteNameOf(branch.name));
  }
  if (names.size === 0) names.add('origin');
  return [...names].sort();
}
