import { Modal, Radio, Space, Typography } from 'antd';

import { useI18nStore, useT } from '@/i18n';
import type { Locale } from '@/i18n';

/** 设置面板：目前只有界面语言，后续全局开关也放这里。 */
export function SettingsModal({ open, onClose }: { open: boolean; onClose(): void }) {
  const t = useT();
  const locale = useI18nStore((state) => state.locale);
  const setLocale = useI18nStore((state) => state.setLocale);

  return (
    <Modal open={open} title={t('settings.title')} footer={null} onCancel={onClose} width={480} destroyOnHidden>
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
