import { isIOSDevice, messengerAppLink, MESSENGER_APP_FALLBACK_MS } from '../lib/messenger-app-link.ts';

/**
 * iOS: кнопка Facebook открывает приложение Messenger напрямую (см. lib/messenger-app-link.ts).
 * Слушаем клик на уровне документа, href берём в момент клика — так учитывается и подмена
 * ссылки через бота (live-links). Аналитика (messenger_click) пишется своим обработчиком, как раньше.
 */
export function installMessengerAppLinks(): void {
  let ios = false;
  try {
    ios = isIOSDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints ?? 0);
  } catch {
    ios = false;
  }
  if (!ios) return;

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const link = target.closest<HTMLAnchorElement>('a[data-live-link="messenger"]');
    if (link === null) return;

    const fallback = link.href;
    const appLink = messengerAppLink(fallback);
    if (appLink === null) return;

    event.preventDefault();

    let left = false;
    const markLeft = (): void => {
      if (document.visibilityState === 'hidden') left = true;
    };
    const onPageHide = (): void => {
      left = true;
    };
    document.addEventListener('visibilitychange', markLeft);
    window.addEventListener('pagehide', onPageHide, { once: true });

    window.setTimeout(() => {
      document.removeEventListener('visibilitychange', markLeft);
      window.removeEventListener('pagehide', onPageHide);
      // Приложение открылось — страница уходила в фон; ничего не делаем.
      if (left || document.visibilityState === 'hidden') return;
      window.location.href = fallback;
    }, MESSENGER_APP_FALLBACK_MS);

    window.location.href = appLink;
  });
}
