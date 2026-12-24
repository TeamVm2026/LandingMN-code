/**
 * Переходник partner-melbet.com/go (MTV, 18.12.2026).
 *
 * Постоянная ссылка для рекламы, постов, описаний соцсетей и сообщений агентам:
 * сразу перекидывает в ТЕКУЩЕГО бота Telegram. Если бота заблокируют, ссылку меняют
 * в админ-боте (/setlink telegram_bot …), и все старые посты ведут на нового бота.
 *
 * Куда ведёт:
 *   1) telegram_bot из KV (то, что задано через @Landing_Links_bot);
 *   2) иначе — бот из сборки (ссылка из HTML главной);
 *   3) иначе — главная страница сайта (кнопки там работают как обычно).
 *
 * Метка источника (?start= у бота) собирается в формате start-codec, чтобы основной
 * бот её понял и аналитика по источникам не терялась:
 *   /go                          → 1_go_x_<язык>
 *   /go?src=fb&c=winter          → 1_fb_x_<язык>_winter
 *   /go?start=1_fb_a_r           → как есть (уже готовая метка)
 *   /go?utm_source=fb&utm_campaign=winter → 1_fb_x_<язык>_winter (как у лендинга)
 *   /go?start=fb_ads             → 1_fb-ads_x_<язык> (любой текст становится источником)
 *   ?lang=mn|ru|en               — язык явно; иначе по Accept-Language, по умолчанию mn
 *   ?dir=affiliate|bank|teamcash — направление; по умолчанию none
 *
 * Здесь только чистая логика без сети — её гоняют юнит-тесты (tests/unit/go-link.test.ts).
 */

import {
  DIRECTIONS,
  LIMITS,
  LOCALES,
  decodeStart,
  encodeStart,
  normalizeToken,
  type Direction,
  type Locale,
} from '../../lib/start-codec.ts';
import { validateLink, type LiveLinks } from '../../lib/live-links.ts';

export const GO_DEFAULT_SOURCE = 'go';

function pickLocale(param: string | null, acceptLanguage: string | null): Locale {
  const explicit = (param ?? '').trim().toLowerCase();
  if (explicit in LOCALES) return explicit as Locale;
  for (const part of (acceptLanguage ?? '').split(',')) {
    const lang = part.split(';')[0]?.trim().toLowerCase().slice(0, 2) ?? '';
    if (lang in LOCALES) return lang as Locale;
  }
  return 'mn';
}

function pickDirection(param: string | null): Direction {
  const value = (param ?? '').trim().toLowerCase();
  return value in DIRECTIONS ? (value as Direction) : 'none';
}

/** Значение ?start= для основного бота по параметрам ссылки /go. */
export function goStartPayload(params: URLSearchParams, acceptLanguage: string | null): string {
  const ready = params.get('start') ?? '';
  // click = 'go' — отметка «пришёл по ссылке /go»: по ней бот отличает переходник от кнопок лендинга.
  const decoded = decodeStart(ready);
  if (decoded !== null) return encodeStart({ ...decoded, click: decoded.click || GO_DEFAULT_SOURCE });

  // utm_* — те же метки, что читает лендинг (src/lib/attribution.ts): рекламщики ставят их по привычке.
  const rawSource = params.get('src') ?? params.get('source') ?? params.get('utm_source') ?? ready;
  const source = normalizeToken(rawSource, LIMITS.source) || GO_DEFAULT_SOURCE;
  const rawCampaign = params.get('c') ?? params.get('campaign') ?? params.get('utm_campaign') ?? '';
  const campaign = normalizeToken(rawCampaign, LIMITS.campaign);
  return encodeStart({
    source,
    direction: pickDirection(params.get('dir')),
    locale: pickLocale(params.get('lang'), acceptLanguage),
    campaign,
    click: GO_DEFAULT_SOURCE,
  });
}

/**
 * Адрес, куда перекинуть посетителя /go. stored — ссылки из KV, build — ссылки из
 * сборки (HTML главной). Ничего не годится — главная сайта.
 */
export function goTarget(
  requestUrl: string,
  acceptLanguage: string | null,
  stored: LiveLinks,
  build: LiveLinks,
): string {
  const url = new URL(requestUrl);
  const check = (raw: string | undefined): string | null =>
    raw === undefined ? null : validateLink('telegram_bot', raw);
  const bot = check(stored.telegram_bot) ?? check(build.telegram_bot);
  if (bot === null) return `${url.origin}/`;
  const target = new URL(bot);
  target.searchParams.set('start', goStartPayload(url.searchParams, acceptLanguage));
  return target.toString();
}
