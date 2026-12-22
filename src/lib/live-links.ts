/**
 * «Живые» ссылки лендинга: куда ведут кнопки Telegram / Messenger / соцсетей,
 * меняется через админ-бота в Telegram, без правки кода и без пересборки.
 *
 * Как это устроено (17.12.2026, MTV):
 *  - В HTML по-прежнему стоят ссылки из сборки (PUBLIC_* из .env) — это ЗАПАСНОЙ
 *    вариант. Если хранилище пустое или недоступно, сайт работает как раньше.
 *  - Админ-бот (workers/bot/links-bot.ts) пишет ссылки в Cloudflare KV
 *    (src/server/links/store.ts), функция /api/links отдаёт их сайту.
 *  - Скрипт на странице подменяет href у кнопок с атрибутом data-live-link="<ключ>".
 *    У бота Telegram параметр ?start=… (атрибуция) переносится со старой ссылки на новую.
 *  - Каждая ссылка проверяется по белому списку доменов при записи, при отдаче
 *    и в браузере.
 *
 * Здесь только чистые функции без DOM и без сети: их используют бот, функция, браузер
 * и юнит-тесты (tests/unit/live-links.test.ts).
 */

/** Ключи ссылок. Менять только вместе с разметкой (data-live-link) и подсказками бота. */
export const LINK_KEYS = [
  'telegram_bot',
  'telegram_manager',
  'messenger',
  'facebook',
  'instagram',
] as const;

export type LinkKey = (typeof LINK_KEYS)[number];

export type LiveLinks = Partial<Record<LinkKey, string>>;

/**
 * Белый список доменов по каждому ключу. Таблицу правят люди: опечатка или чужая
 * ссылка не должна увести посетителя на случайный (или фишинговый) сайт.
 * Ссылка, не прошедшая проверку, не сохраняется ботом и не попадает на сайт.
 */
const ALLOWED_HOSTS: Record<LinkKey, readonly string[]> = {
  telegram_bot: ['t.me', 'telegram.me'],
  telegram_manager: ['t.me', 'telegram.me'],
  messenger: ['m.me', 'www.m.me'],
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'fb.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
};

const URL_MAX_LEN = 300;

/** Возвращает нормализованную ссылку или null, если она не годится для этого ключа. */
export function validateLink(key: LinkKey, raw: string): string | null {
  const value = raw.trim();
  if (value === '' || value.length > URL_MAX_LEN) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (!ALLOWED_HOSTS[key].includes(url.hostname.toLowerCase())) return null;
  if (url.pathname === '/' || url.pathname === '') return null;
  // Эти параметры подставляет сам сайт, в сохранённой ссылке их быть не должно:
  // у бота ?start= (атрибуция), у Messenger ?ref= (язык страницы для ManyChat).
  const carried = CARRIED_PARAM[key];
  if (carried !== undefined) url.searchParams.delete(carried);
  return url.toString();
}

/**
 * Параметр, который сайт сам ставит в ссылку и переносит при подмене из KV:
 *  - telegram_bot: ?start=… — атрибуция для бота;
 *  - messenger: ?ref=lp_<язык> — ManyChat (триггер Messenger Ref URL) по нему
 *    выбирает приветствие на языке страницы, с которой пришёл человек.
 */
const CARRIED_PARAM: Partial<Record<LinkKey, string>> = {
  telegram_bot: 'start',
  messenger: 'ref',
};

/** Значения ref для Messenger по языку страницы. Менять только вместе с триггерами в ManyChat. */
export const MESSENGER_REF = { mn: 'lp_mn', ru: 'lp_ru', en: 'lp_en' } as const;

/** Ссылка на Messenger с ?ref=lp_<язык>. Если ссылка не разбирается — отдаём как есть. */
export function messengerHref(base: string, locale: keyof typeof MESSENGER_REF): string {
  try {
    const url = new URL(base);
    url.searchParams.set('ref', MESSENGER_REF[locale]);
    return url.toString();
  } catch {
    return base;
  }
}

/** Проверка записи из KV и JSON с /api/links (доверяем, но проверяем). */
export function sanitizeLinks(raw: unknown): LiveLinks {
  const links: LiveLinks = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return links;
  for (const key of LINK_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== 'string') continue;
    const url = validateLink(key, value);
    if (url !== null) links[key] = url;
  }
  return links;
}

/**
 * Новый href для кнопки. У бота Telegram сохраняет ?start=…, у Messenger — ?ref=…
 * из текущей ссылки, чтобы не сломать атрибуцию и язык приветствия. Если подменять нечего, возвращает текущий href.
 */
export function nextHref(key: LinkKey, currentHref: string, links: LiveLinks): string {
  const target = links[key];
  if (target === undefined) return currentHref;
  const carried = CARRIED_PARAM[key];
  if (carried === undefined) return target;
  let value: string | null = null;
  try {
    value = new URL(currentHref).searchParams.get(carried);
  } catch {
    value = null;
  }
  if (value === null || value === '') return target;
  const url = new URL(target);
  url.searchParams.set(carried, value);
  return url.toString();
}

function decodeAttr(v: string): string {
  return v
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Ссылки «из сборки» — те, что зашиты в HTML страницы (KV-подмена делается уже в браузере).
 * Берём первую <a data-live-link="ключ" href="…"> на каждый ключ и проверяем по белому
 * списку (у бота ?start= при этом отрезается). Нужна боту ссылок (/links) и переходнику /go.
 */
export function extractBuildLinks(html: string): LiveLinks {
  const out: LiveLinks = {};
  for (const tag of html.match(/<a\b[^>]*>/gi) ?? []) {
    const key = /\sdata-live-link="([a-z_]+)"/.exec(tag)?.[1] ?? '';
    const href = /\shref="([^"]*)"/.exec(tag)?.[1];
    if (!(LINK_KEYS as readonly string[]).includes(key) || href === undefined) continue;
    const linkKey = key as LinkKey;
    if (out[linkKey] !== undefined) continue;
    const url = validateLink(linkKey, decodeAttr(href));
    if (url !== null) out[linkKey] = url;
  }
  return out;
}
