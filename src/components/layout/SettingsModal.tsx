import { useEffect, useState } from 'react';
import { App, Button, Input, Modal, Radio, Select, Space, Tooltip, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';

import { openWithApi, settingsApi } from '@/api/git';
import type { OpenWithEntry, PullStrategy } from '@/api/types';
import { useI18nStore, useT } from '@/i18n';
import type { Locale } from '@/i18n';

const KINDS = ['terminal', 'app', 'command'] as const;

function splitArgs(value: string): string[] {
  return value
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** 设置面板：界面语言 + 「打开目录」的工具列表。 */
export function SettingsModal({ open, onClose }: { open: boolean; onClose(): void }) {
  const t = useT();
  const { message } = App.useApp();
  const locale = useI18nStore((state) => state.locale);
  const setLocale = useI18nStore((state) => state.setLocale);

  const [entries, setEntries] = useState<OpenWithEntry[]>([]);
  const [pullStrategy, setPullStrategy] = useState<PullStrategy>('merge');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    settingsApi
      .getSettings()
      .then((settings) => {
        if (!cancelled) setPullStrategy(settings.pullStrategy);
      })
      .catch(() => undefined);
    openWithApi
      .list()
      .then((items) => {
        if (cancelled) return;
        setEntries(
          items.map(({ id, label, kind, target, args }) => ({ id, label, kind, target, args })),
        );
        setDirty(false);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const update = (index: number, patch: Partial<OpenWithEntry>) => {
    setEntries((current) =>
      current.map((entry, position) => (position === index ? { ...entry, ...patch } : entry)),
    );
    setDirty(true);
  };

  const addEntry = () => {
    setEntries((current) => [
      ...current,
      {
        id: `custom-${Date.now().toString(36)}`,
        label: t('openWith.newLabel'),
        kind: 'command',
        target: '',
        args: [],
      },
    ]);
    setDirty(true);
  };

  const restore = async () => {
    try {
      const defaults = await openWithApi.defaults();
      setEntries(defaults);
      setDirty(true);
    } catch {
      message.error(t('openWith.saveFailed'));
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await openWithApi.save(entries);
      setDirty(false);
      message.success(t('openWith.saved'));
      window.dispatchEvent(new Event('bonsai:settings-changed'));
    } catch {
      message.error(t('openWith.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t('settings.title')}
      onCancel={onClose}
      width={720}
      footer={null}
      destroyOnHidden
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div>
          <Typography.Text type="secondary">{t('settings.language')}</Typography.Text>
          <div style={{ marginTop: 8 }}>
            <Radio.Group
              value={locale}
              onChange={(event) => setLocale(event.target.value as Locale)}
              optionType="button"
              buttonStyle="solid"
              options={[
                { value: 'zh', label: '中文' },
                { value: 'en', label: 'English' },
              ]}
            />
          </div>
        </div>

        <div>
          <Typography.Text type="secondary">{t('settings.pull')}</Typography.Text>
          <Typography.Paragraph type="secondary" style={{ margin: '4px 0 8px', fontSize: 12 }}>
            {t('settings.pullHint')}
          </Typography.Paragraph>
          <Radio.Group
            value={pullStrategy}
            optionType="button"
            buttonStyle="solid"
            onChange={(event) => {
              const next = event.target.value as PullStrategy;
              setPullStrategy(next);
              void (async () => {
                try {
                  await settingsApi.savePullStrategy(next);
                  window.dispatchEvent(new Event('bonsai:settings-changed'));
                  message.success(t('openWith.saved'));
                } catch {
                  message.error(t('openWith.saveFailed'));
                }
              })();
            }}
            options={[
              { value: 'merge', label: t('settings.pull.merge') },
              { value: 'rebase', label: t('settings.pull.rebase') },
              { value: 'ff-only', label: t('settings.pull.ffOnly') },
            ]}
          />
        </div>

        <div>
          <Typography.Text type="secondary">{t('openWith.title')}</Typography.Text>
          <Typography.Paragraph type="secondary" style={{ margin: '4px 0 8px', fontSize: 12 }}>
            {t('openWith.hint')}
          </Typography.Paragraph>

          <div className="settings-open-with">
            {entries.length === 0 && (
              <div className="settings-open-with__empty">{t('openWith.emptyConfig')}</div>
            )}
            {entries.map((entry, index) => (
              <div className="settings-open-with__row" key={entry.id}>
                <Input
                  value={entry.label}
                  placeholder={t('openWith.label')}
                  style={{ width: 120 }}
                  onChange={(event) => update(index, { label: event.target.value })}
                />
                <Select
                  value={entry.kind}
                  style={{ width: 110 }}
                  options={KINDS.map((kind) => ({
                    value: kind,
                    label: t(`openWith.kind.${kind}`),
                  }))}
                  onChange={(kind) => update(index, { kind })}
                />
                <Input
                  value={entry.target}
                  placeholder={t('openWith.target')}
                  style={{ flex: 1 }}
                  onChange={(event) => update(index, { target: event.target.value })}
                />
                <Input
                  value={entry.args.join(' ')}
                  placeholder={t('openWith.args')}
                  style={{ width: 130 }}
                  onChange={(event) =>
                    update(index, { args: splitArgs(event.target.value) })
                  }
                />
                <Tooltip title={t('common.delete')}>
                  <Button
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => {
                      setEntries((current) => current.filter((_, position) => position !== index));
                      setDirty(true);
                    }}
                  />
                </Tooltip>
              </div>
            ))}
          </div>

          <Space style={{ marginTop: 10 }}>
            <Button size="small" icon={<PlusOutlined />} onClick={addEntry}>
              {t('openWith.add')}
            </Button>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => void restore()}>
              {t('openWith.restore')}
            </Button>
            <Button size="small" type="primary" loading={saving} disabled={!dirty} onClick={() => void save()}>
              {t('openWith.save')}
            </Button>
          </Space>
        </div>

        <div>
          <Typography.Text type="secondary">{t('settings.about')}</Typography.Text>
          <Typography.Paragraph style={{ marginTop: 6, marginBottom: 0 }}>
            {t('settings.aboutBody')}
          </Typography.Paragraph>
        </div>
        <div>
          <Typography.Text type="secondary">{t('settings.phase')}</Typography.Text>
          <Typography.Paragraph style={{ marginTop: 6, marginBottom: 0 }}>
            {t('settings.phaseBody')}
          </Typography.Paragraph>
        </div>
      </Space>
    </Modal>
  );
}
