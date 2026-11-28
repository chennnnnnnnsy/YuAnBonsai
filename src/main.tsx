import React from 'react';
import ReactDOM from 'react-dom/client';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import enUS from 'antd/locale/en_US';
import App from './App';
import { sereneTheme } from './themes/sereneTheme';
import { useI18nStore } from './i18n';
import './styles/global.css';

/** 语言切换要同时驱动 antd 组件文案与业务文案，所以 ConfigProvider 放在订阅端。 */
function Root() {
  const locale = useI18nStore((state) => state.locale);
  return (
    <ConfigProvider theme={sereneTheme} locale={locale === 'zh' ? zhCN : enUS}>
      <AntdApp>
        <App />
      </AntdApp>
    </ConfigProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
