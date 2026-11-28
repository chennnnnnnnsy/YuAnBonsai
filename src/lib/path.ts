/** 取路径最后一段，兼容 Windows 反斜杠与结尾斜杠。 */
export function basename(path: string): string {
  const normalized = path.replace(/[\\/]+$/, '');
  const segments = normalized.split(/[\\/]/);
  return segments[segments.length - 1] || path;
}

/** 把 home 目录前缀缩成 ~，用于在选择器里显示更短的工作区路径。 */
export function tildify(path: string, homeDir: string | null): string {
  if (!homeDir) return path;
  const normalizedHome = homeDir.replace(/[\\/]+$/, '');
  if (path === normalizedHome) return '~';
  if (path.startsWith(`${normalizedHome}/`) || path.startsWith(`${normalizedHome}\\`)) {
    return `~${path.slice(normalizedHome.length)}`;
  }
  return path;
}

/** 取短哈希（默认 7 位），空值返回空串。 */
export function shortHash(hash: string | null | undefined, length = 7): string {
  if (!hash) return '';
  return hash.slice(0, length);
}
