import { useCallback } from 'react';
import { create } from 'zustand';
import { messages } from '@/i18n/messages';

export type Locale = 'zh' | 'en';

const LOCALE_KEY = 'yuanbonsai:locale';

function detectLocale(): Locale {
  try {
    const stored = localStorage.getItem(LOCALE_KEY);
    if (stored === 'zh' || stored === 'en') return stored;
  } catch {
    // localStorage 在隐私模式下可能不可用，走系统语言探测。
  }
  const language = typeof navigator === 'undefined' ? 'zh' : navigator.language;
  return language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

interface I18nState {
  locale: Locale;
  setLocale(locale: Locale): void;
}

export const useI18nStore = create<I18nState>((set) => ({
  locale: detectLocale(),
  setLocale: (locale) => {
    try {
      localStorage.setItem(LOCALE_KEY, locale);
    } catch {
      // 忽略：切语言失败不影响当前会话。
    }
    set({ locale });
  },
}));

/** 取当前语言下的文案；缺键时回落到中文，再回落到键名本身。 */
export function translate(
  locale: Locale,
  key: string,
  vars?: Record<string, string | number>,
): string {
  const template = messages[locale][key] ?? messages.zh[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    vars[name] === undefined ? `{${name}}` : String(vars[name]),
  );
}

/** 组件里用：`const t = useT(); t('nav.fetch')`。 */
export function useT() {
  const locale = useI18nStore((state) => state.locale);
  return useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(locale, key, vars),
    [locale],
  );
}
