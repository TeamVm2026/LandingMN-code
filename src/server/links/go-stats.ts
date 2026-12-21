/**
 * Статистика переходов по partner-melbet.com/go (21.12.2026).
 *
 * Пишет functions/go.ts (по одной записи на переход, в фоне), читает команда /stats
 * админ-бота ссылок (workers/bot/links-bot.ts).
 *
 * Хранение: один ключ KV на день по Улан-Батору — `go_stats_mtv:YYYY-MM-DD`,
 * значение `{ t: всего, s: { источник: число }, c: true если упёрлись в потолок }`.
 * Ключ живёт 40 дней. Личных данных нет — только счётчики по источникам.
 *
 * Потолок GO_STATS_DAILY_WRITE_CAP: KV на этом аккаунте общий с журналом заявок, а
 * число записей в сутки ограничено тарифом. Статистика не должна отнимать лимит у
 * заявок, поэтому после потолка за день новые переходы не пишутся (в /stats: «N+»).
 *
 * Счётчики примерные: KV не атомарный, при почти одновременных переходах из разных
 * мест один из плюсов может потеряться. Для «сколько и откуда» этого хватает.
 */

export const GO_STATS_PREFIX = 'go_stats_mtv:';
export const GO_STATS_DAILY_WRITE_CAP = 200;
export const GO_STATS_TTL_SECONDS = 40 * 24 * 60 * 60;
const TIME_ZONE = 'Asia/Ulaanbaatar';
const MAX_SOURCES_PER_DAY = 50;

export interface GoStatsKv {
  get(key: string, type: 'json'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface DayStats {
  t: number;
  s: Record<string, number>;
  c?: true;
}

/** Ссылки предпросмотра и роботы тоже открывают /go — их не считаем. */
const NOT_A_PERSON = /bot|crawl|spider|preview|facebookexternalhit|facebookcatalog|whatsapp|telegram|slack|discord|skype|vkshare|curl|wget|python|okhttp|headless|lighthouse/i;

export function isCountableVisit(method: string, userAgent: string | null): boolean {
  if (method !== 'GET') return false;
  const ua = (userAgent ?? '').trim();
  return ua !== '' && !NOT_A_PERSON.test(ua);
}

/** Дата YYYY-MM-DD по Улан-Батору. */
export function dayOf(ms: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function dayKey(ms: number): string {
  return GO_STATS_PREFIX + dayOf(ms);
}

function parseDay(raw: unknown): DayStats {
  const empty: DayStats = { t: 0, s: {} };
  if (typeof raw !== 'object' || raw === null) return empty;
  const r = raw as Record<string, unknown>;
  const t = typeof r.t === 'number' && Number.isFinite(r.t) && r.t >= 0 ? Math.floor(r.t) : 0;
  const s: Record<string, number> = {};
  if (typeof r.s === 'object' && r.s !== null) {
    for (const [k, v] of Object.entries(r.s as Record<string, unknown>)) {
      if (/^[a-z0-9_-]{1,32}$/.test(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) s[k] = Math.floor(v);
    }
  }
  return r.c === true ? { t, s, c: true } : { t, s };
}

/** +1 переход за сегодня. Никогда не бросает: статистика не должна ломать переход. */
export async function recordGoVisit(kv: GoStatsKv, source: string, now: number): Promise<'written' | 'capped' | 'failed'> {
  const key = dayKey(now);
  try {
    const day = parseDay(await kv.get(key, 'json'));
    if (day.t >= GO_STATS_DAILY_WRITE_CAP) {
      if (day.c) return 'capped';
      day.c = true;
      await kv.put(key, JSON.stringify(day), { expirationTtl: GO_STATS_TTL_SECONDS });
      return 'capped';
    }
    const src = /^[a-z0-9_-]{1,32}$/.test(source) ? source : 'other';
    const bucket = src in day.s || Object.keys(day.s).length < MAX_SOURCES_PER_DAY ? src : 'other';
    day.t += 1;
    day.s[bucket] = (day.s[bucket] ?? 0) + 1;
    await kv.put(key, JSON.stringify(day), { expirationTtl: GO_STATS_TTL_SECONDS });
    return 'written';
  } catch {
    return 'failed';
  }
}

export interface GoStatsSummary {
  today: number;
  week: number;
  month: number;
  sources: Array<[string, number]>;
  capped: boolean;
}

/** Сводка за сегодня, 7 и 30 дней (по Улан-Батору). */
export async function readGoStats(kv: Pick<GoStatsKv, 'get'>, now: number): Promise<GoStatsSummary> {
  const days = Array.from({ length: 30 }, (_, i) => now - i * 24 * 60 * 60 * 1000);
  const loaded = await Promise.all(days.map((ms) => kv.get(dayKey(ms), 'json').then(parseDay, () => parseDay(null))));
  const sources = new Map<string, number>();
  let week = 0, month = 0, capped = false;
  loaded.forEach((d, i) => {
    month += d.t;
    if (i < 7) week += d.t;
    if (d.c) capped = true;
    for (const [k, v] of Object.entries(d.s)) sources.set(k, (sources.get(k) ?? 0) + v);
  });
  return {
    today: loaded[0]?.t ?? 0,
    week,
    month,
    sources: [...sources.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    capped,
  };
}

export function formatGoStats(st: GoStatsSummary): string {
  if (st.month === 0) return 'Переходов по /go за 30 дней пока не было.';
  const plus = st.capped ? '+' : '';
  const lines = [
    'Переходы по /go (по Улан-Батору)',
    '',
    `Сегодня: ${st.today}`,
    `7 дней: ${st.week}${plus}`,
    `30 дней: ${st.month}${plus}`,
    '',
    'По источникам за 30 дней:',
    ...st.sources.map(([k, v]) => `${k === 'go' ? 'go (без метки)' : k} — ${v}`),
  ];
  if (st.capped) lines.push('', `«+» — в какие-то дни было больше ${GO_STATS_DAILY_WRITE_CAP} переходов, сверх этого не считали.`);
  lines.push('', 'Считаются только люди: превью ссылок и роботы не входят. Числа примерные.');
  return lines.join('\n');
}
