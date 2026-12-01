import { useMemo, useState } from 'react';
import { App, Button, Checkbox, Empty, Input, Modal, Typography } from 'antd';
import { InboxOutlined } from '@ant-design/icons';

import { formatDateTime } from '@/lib/time';
import { shortHash } from '@/lib/path';
import { useNavStore } from '@/stores/useNavStore';
import { useViewStore } from '@/stores/useViewStore';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import { useT } from '@/i18n';

interface StashManagerModalProps {
  open: boolean;
  onClose(): void;
}

/** 贮藏的批量管理：多选后一次性删除，按 index 从大到小执行避免索引漂移。 */
export function StashManagerModal({ open, onClose }: StashManagerModalProps) {
  const t = useT();
  const { modal, message } = App.useApp();
  const stashes = useWorkspaceStore((state) => state.stashes);
  const stashDropMany = useWorkspaceStore((state) => state.stashDropMany);
  const reset = useNavStore((state) => state.reset);
  const selection = useNavStore((state) => state.selection);
  const setMainView = useViewStore((state) => state.setMainView);

  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [keyword, setKeyword] = useState('');

  const ordered = useMemo(() => {
    const value = keyword.trim().toLowerCase();
    const list = [...stashes].sort((a, b) => a.index - b.index);
    if (!value) return list;
    return list.filter((stash) => stash.message.toLowerCase().includes(value));
  }, [stashes, keyword]);
  const selectedCount = selected.length;
  const allSelected = ordered.length > 0 && selectedCount === ordered.length;

  const close = () => {
    setSelected([]);
    onClose();
  };

  const toggle = (index: number, checked: boolean) => {
    setSelected((current) =>
      checked ? [...current, index] : current.filter((value) => value !== index),
    );
  };

  const remove = () => {
    if (selectedCount === 0) return;
    modal.confirm({
      title: t('stash.batchDeleteTitle', { count: selectedCount }),
      okText: t('stash.batchDelete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      content: (
        <Typography.Paragraph type="danger" strong style={{ marginBottom: 0 }}>
          {t('stash.batchDeleteBody')}
        </Typography.Paragraph>
      ),
      onOk: async () => {
        setBusy(true);
        const failure = await stashDropMany(selected);
        setBusy(false);
        if (failure) {
          message.error(failure.message);
          return;
        }
        if (selection?.type === 'STASH' && selected.includes(selection.index)) {
          reset();
          setMainView('COMMIT_GRAPH');
        }
        setSelected([]);
        message.success(t('stash.deleted', { count: selectedCount }));
      },
    });
  };

  return (
    <Modal
      open={open}
      title={t('stash.manageTitle')}
      onCancel={close}
      width={720}
      footer={
        <div className="stash-manager__footer">
          <Button onClick={close}>{t('common.close')}</Button>
          <Button danger disabled={selectedCount === 0} loading={busy} onClick={remove}>
            {t('stash.batchDelete')} ({selectedCount})
          </Button>
        </div>
      }
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
        {t('stash.manageHint')}
      </Typography.Paragraph>
      <Input
        allowClear
        size="small"
        className="manager-search"
        placeholder={t('stash.searchPlaceholder')}
        value={keyword}
        onChange={(event) => setKeyword(event.target.value)}
      />

      {ordered.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('sidebar.emptyStashes')} />
      ) : (
        <div className="stash-manager">
          <div className="stash-manager__head">
            <Checkbox
              checked={allSelected}
              indeterminate={selectedCount > 0 && !allSelected}
              onChange={(event) =>
                setSelected(event.target.checked ? ordered.map((stash) => stash.index) : [])
              }
            >
              {t('common.selectAll')}
            </Checkbox>
            <span className="stash-manager__count">{t('stash.manageCount', { count: ordered.length })}</span>
          </div>
          {ordered.map((stash) => (
            <div className="stash-manager__row" key={`${stash.index}-${stash.hash}`}>
              <Checkbox
                checked={selected.includes(stash.index)}
                onChange={(event) => toggle(stash.index, event.target.checked)}
              />
              <InboxOutlined className="stash-manager__icon" />
              <div className="stash-manager__body">
                <span className="stash-manager__message" title={stash.message}>
                  {stash.message}
                </span>
                <span className="stash-manager__meta">
                  #{stash.index} · {formatDateTime(stash.timestamp)} · {shortHash(stash.hash)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
