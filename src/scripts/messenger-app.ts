import { isIOSDevice, messengerAppLink, MESSENGER_APP_FALLBACK_MS } from '../lib/messenger-app-link.ts';
import { track } from './analytics/bus';

/**
 * iOS: кнопка Facebook (см. lib/messenger-app-link.ts и components/MessengerAppSheet.astro).
 *
 * Сайт не может узнать, установлен ли Messenger, а прямая ссылка fb-messenger:// без приложения
 * даёт системную ошибку Safari «адрес недействителен». Поэтому на iOS по нажатию показываем
 * окошко: «Открыть Messenger» (сразу чат в приложении) или «У меня нет Messenger» (обычная m.me).
 * href берём в момент клика — так учитывается подмена ссылки через бота (live-links).
 * Аналитика: messenger_click (нажатие на кнопку Facebook) пишется своим обработчиком, как раньше;
 * выбор в окошке — messenger_sheet_app / messenger_sheet_web / messenger_sheet_close.
 */

function openApp(appLink: string, fallback: string): void {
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
}

export function installMessengerAppLinks(): void {
  let ios = false;
  try {
    ios = isIOSDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints ?? 0);
  } catch {
    ios = false;
  }
  if (!ios) return;

  const sheet = document.querySelector<HTMLElement>('[data-messenger-sheet]');
  // Без окошка на странице оставляем обычную ссылку m.me — без системной ошибки.
  if (sheet === null) return;
  // Переносим в <body>: у предков в первом экране есть фильтры/трансформации,
  // из-за которых position: fixed считался бы от них, а не от окна.
  document.body.appendChild(sheet);

  const appBtn = sheet.querySelector<HTMLButtonElement>('[data-msheet-app]');
  const webBtn = sheet.querySelector<HTMLButtonElement>('[data-msheet-web]');
  if (appBtn === null || webBtn === null) return;

  let pending: { appLink: string; fallback: string; opener: HTMLElement } | null = null;

  const placement = (): string | undefined => pending?.opener.dataset.trackPlacement;

  const close = (): void => {
    if (pending !== null) track('messenger_sheet_close', { placement: placement() });
    sheet.hidden = true;
    const opener = pending?.opener;
    pending = null;
    opener?.focus({ preventScroll: true });
  };

  appBtn.addEventListener('click', () => {
    if (pending === null) return;
    const { appLink, fallback } = pending;
    track('messenger_sheet_app', { placement: placement() });
    sheet.hidden = true;
    pending = null;
    openApp(appLink, fallback);
  });

  webBtn.addEventListener('click', () => {
    if (pending === null) return;
    const { fallback } = pending;
    track('messenger_sheet_web', { placement: placement() });
    sheet.hidden = true;
    pending = null;
    window.location.href = fallback;
  });

  for (const el of sheet.querySelectorAll<HTMLElement>('[data-msheet-close]')) {
    el.addEventListener('click', close);
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !sheet.hidden) close();
  });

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
    pending = { appLink, fallback, opener: link };
    sheet.hidden = false;
    appBtn.focus({ preventScroll: true });
  });
}
