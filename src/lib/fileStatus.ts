/** 文件状态到 UI 文案 / 字母 / 色调的映射。 */
export interface FileStatusMeta {
  letter: string;
  label: string;
  tone: 'add' | 'modify' | 'delete' | 'untracked' | 'conflict';
}

export function fileStatusMeta(status: string): FileStatusMeta {
  switch (status) {
    case 'added':
      return { letter: 'A', label: '新增', tone: 'add' };
    case 'modified':
      return { letter: 'M', label: '修改', tone: 'modify' };
    case 'deleted':
      return { letter: 'D', label: '删除', tone: 'delete' };
    case 'renamed':
      return { letter: 'R', label: '重命名', tone: 'modify' };
    case 'untracked':
      return { letter: 'U', label: '未跟踪', tone: 'untracked' };
    case 'conflicted':
      return { letter: '!', label: '冲突', tone: 'conflict' };
    case 'typechange':
      return { letter: 'T', label: '类型变更', tone: 'modify' };
    default:
      return { letter: '?', label: status, tone: 'modify' };
  }
}
