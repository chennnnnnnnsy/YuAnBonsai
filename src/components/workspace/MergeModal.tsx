import { Modal } from 'antd';
import { MergeEditor } from '@/components/merge/MergeEditor';

interface MergeModalProps {
  path: string | null;
  onClose(): void;
}

/** 整文件三栏合并：冲突行在列表里点开，弹窗里空间足够，避免内嵌挤压。 */
export function MergeModal({ path, onClose }: MergeModalProps) {
  return (
    <Modal
      open={Boolean(path)}
      title={path ?? ''}
      onCancel={onClose}
      footer={null}
      width={1280}
      destroyOnHidden
      styles={{ body: { padding: 0, maxHeight: '78vh', overflow: 'auto' } }}
    >
      {path && <MergeEditor path={path} hideTitle onResolved={onClose} />}
    </Modal>
  );
}
