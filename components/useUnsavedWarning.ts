'use client';

import { useEffect } from 'react';

const QUESTION = 'Bạn có thay đổi chưa lưu. Rời trang và bỏ các thay đổi này?';

/**
 * Asks before unsaved work is lost. The browser asks when the tab closes or reloads; links inside the site
 * never unload the page, so they are asked about here.
 */
export function useUnsavedWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const beforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
      // Another website unloads the page, and the browser asks then.
      if (link.origin !== window.location.origin || link.pathname === window.location.pathname) return;
      if (window.confirm(QUESTION)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [unsaved]);
}
