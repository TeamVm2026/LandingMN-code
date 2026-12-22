/**
 * Кнопка Facebook (Messenger) на iPhone/iPad.
 *
 * На iOS ссылка m.me из браузера часто открывает не приложение Messenger, а страницу
 * messenger.com «скачайте Messenger» — даже когда приложение установлено (проверено 22.12.2026).
 * Поэтому на iOS сначала открываем приложение напрямую: fb-messenger://user-thread/<ID страницы>,
 * а если оно не открылось (приложения нет) — через FALLBACK_MS уходим по обычной m.me.
 * На Android и компьютерах ничего не меняется.
 *
 * Здесь только чистые функции (без DOM): их проверяют юнит-тесты.
 */

/** Через сколько миллисекунд уходить на обычную m.me, если приложение не открылось. */
export const MESSENGER_APP_FALLBACK_MS = 3000;

/** iPhone / iPad / iPod (iPadOS представляется Mac — отличаем по сенсорному экрану). */
export function isIOSDevice(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return platform === 'MacIntel' && maxTouchPoints > 1;
}

/**
 * fb-messenger://user-thread/<ID> для ссылки вида https://m.me/<числовой ID страницы>.
 * Для любой другой ссылки (имя страницы, чужой домен, мусор) — null: тогда работает обычная ссылка.
 */
export function messengerAppLink(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || (host !== 'm.me' && host !== 'www.m.me')) return null;
  const id = url.pathname.replace(/^\/+|\/+$/g, '');
  if (!/^\d{5,20}$/.test(id)) return null;
  return `fb-messenger://user-thread/${id}`;
}
