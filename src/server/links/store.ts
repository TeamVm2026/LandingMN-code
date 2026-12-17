/**
 * Хранилище «живых» ссылок лендинга в Cloudflare KV (MTV, 17.12.2026).
 *
 * Пишет админ-бот ссылок (workers/bot/links-bot.ts), читает сайт (functions/api/links.ts).
 * Один ключ KV с JSON-записью;
 * каждое значение проходит ту же проверку доменов, что и в браузере
 * (src/lib/live-links.ts), — и при записи, и при чтении.
 *
 * KV — тот же namespace LEADS, что у журнала заявок: он уже привязан и к сайту,
 * и к воркеру бота. Ключ помечен _mtv, чтобы не пересечься с чужими данными.
 */
import { LINK_KEYS, sanitizeLinks, validateLink, type LinkKey, type LiveLinks } from '../../lib/live-links.ts';

export const LINKS_KV_KEY = 'links_mtv';

export interface LinksKv {
  get(key: string, type: 'json'): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
}

export interface LinksRecord {
  v: 1;
  links: LiveLinks;
  /** Когда и кем (Telegram ID) менялась каждая ссылка — для разбора «кто поменял». */
  changes: Partial<Record<LinkKey, { at: number; by: number }>>;
}

function emptyRecord(): LinksRecord {
  return { v: 1, links: {}, changes: {} };
}

/** Читает запись; битая или чужая запись = пустая (сайт живёт на ссылках из сборки). */
export async function readLinksRecord(kv: LinksKv): Promise<LinksRecord> {
  let raw: unknown = null;
  try {
    raw = await kv.get(LINKS_KV_KEY, 'json');
  } catch {
    return emptyRecord();
  }
  if (typeof raw !== 'object' || raw === null) return emptyRecord();
  const rec = raw as Record<string, unknown>;
  const changesRaw = typeof rec.changes === 'object' && rec.changes !== null ? (rec.changes as Record<string, unknown>) : {};
  const changes: LinksRecord['changes'] = {};
  for (const key of LINK_KEYS) {
    const c = changesRaw[key] as { at?: unknown; by?: unknown } | undefined;
    if (c && typeof c.at === 'number' && typeof c.by === 'number') changes[key] = { at: c.at, by: c.by };
  }
  return { v: 1, links: sanitizeLinks(rec.links), changes };
}

export async function readStoredLinks(kv: LinksKv): Promise<LiveLinks> {
  return (await readLinksRecord(kv)).links;
}

export type SetLinkResult =
  | { ok: true; url: string; record: LinksRecord }
  | { ok: false; reason: 'bad-url' };

/** Записать ссылку. Невалидная ссылка не пишется. */
export async function setStoredLink(
  kv: LinksKv,
  key: LinkKey,
  rawUrl: string,
  by: number,
  now: number,
): Promise<SetLinkResult> {
  const url = validateLink(key, rawUrl);
  if (url === null) return { ok: false, reason: 'bad-url' };
  const record = await readLinksRecord(kv);
  record.links[key] = url;
  record.changes[key] = { at: now, by };
  await kv.put(LINKS_KV_KEY, JSON.stringify(record));
  return { ok: true, url, record };
}

/** Убрать ссылку из хранилища — кнопка вернётся к ссылке из сборки. */
export async function resetStoredLink(kv: LinksKv, key: LinkKey, by: number, now: number): Promise<LinksRecord> {
  const record = await readLinksRecord(kv);
  delete record.links[key];
  record.changes[key] = { at: now, by };
  await kv.put(LINKS_KV_KEY, JSON.stringify(record));
  return record;
}
