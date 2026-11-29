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
  // 入参既可能是本地名（feature/ui），也可能是远程名（origin/feature/ui）；
  // 后者需要先去掉远端前缀，否则永远匹配不到。
  const isRemoteName = branches.remote.some((branch) => branch.name === name);
  const short = isRemoteName ? remoteBranchShortName(name) : name;
  return branches.local.some((branch) => branch.name === short);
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
