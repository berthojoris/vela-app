import { useEffect, useState, type ReactNode } from 'react';
import { loadIconResolver, velaResolver, type FileIconResolver } from '../../lib/iconThemes/resolver';
import type { IconColorScheme } from '../../lib/iconThemes/types';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useNoticeStore } from '../../stores/useNoticeStore';
import { IconThemeContext } from './iconThemeContext';

const documentScheme = (): IconColorScheme =>
  typeof document !== 'undefined' && !document.documentElement.classList.contains('dark') ? 'light' : 'dark';

/**
 * Loads the file icon theme chosen in Appearance settings and shares one cached resolver with
 * every file and folder icon. The previous theme stays visible until the next one has loaded.
 */
export function IconThemeProvider({ children }: { children: ReactNode }) {
  const themeId = useSettingsStore((state) => state.iconTheme);
  const [resolver, setResolver] = useState<FileIconResolver>(velaResolver);
  useEffect(() => {
    let cancelled = false;
    loadIconResolver(themeId, documentScheme())
      .then((next) => {
        if (!cancelled) setResolver(next);
      })
      .catch((error) => {
        if (cancelled) return;
        setResolver(velaResolver);
        useNoticeStore.getState().report('Unable to load the file icon theme', error);
      });
    return () => {
      cancelled = true;
    };
  }, [themeId]);
  return <IconThemeContext.Provider value={resolver}>{children}</IconThemeContext.Provider>;
}
