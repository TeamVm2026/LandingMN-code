/**
 * Админ-бот ссылок лендинга (MTV, 17.12.2026).
 *
 * Отдельный Telegram-бот (свой токен от @BotFather), но в том же воркере, что и бот
 * лендинга: если бота лендинга заблокируют, ссылку на нового бота меняют через этот.
 *
 *   /links                     — текущие ссылки
 *   /setlink <ключ> <ссылка>   — поменять (ссылка проверяется по белому списку доменов)
 *   /resetlink <ключ>          — вернуть ссылку из сборки
 *
 * Команды принимаются ТОЛЬКО в личке и ТОЛЬКО от Telegram ID из LINKS_BOT_ADMIN_IDS.
 * Всем остальным бот молчит. Хранилище — src/server/links/store.ts.
 */
import { LINK_KEYS, type LinkKey } from '../../src/lib/live-links.ts';
import { readLinksRecord, resetStoredLink, setStoredLink, type LinksKv } from '../../src/server/links/store.ts';
import {
  TELEGRAM_ATTEMPT_TIMEOUT_MS,
  allowedApiBase,
  sendMessage,
  type FetchLike,
} from '../../src/server/lead/telegram.ts';
import { WEBHOOK_BODY_MAX_BYTES, timingSafeEqualStr } from './webhook.ts';

export const LINKS_WEBHOOK_PATH = '/tg/links-webhook';

const SECRET_HEADER = 'X-Telegram-Bot-Api-Secret-Token';

export interface LinksBotEnv {
  LEADS?: LinksKv;
  LINKS_BOT_TOKEN?: string;
  LINKS_BOT_WEBHOOK_SECRET?: string;
  /** Telegram ID админов через запятую: "123456789, 987654321". */
  LINKS_BOT_ADMIN_IDS?: string;
  TG_API_BASE?: string;
  /** Сайт, с которого /links берёт ссылки «из сборки» (тот же адрес, что у монитора). */
  MONITOR_TARGET_URL?: string;
}

export interface LinksBotDeps {
  fetchImpl?: FetchLike;
  now?: () => number;
}

const KEY_HINTS: Record<LinkKey, string> = {
  telegram_bot: 'бот в кнопках Telegram (t.me)',
  telegram_manager: 'менеджер: подвал и страницы сайта (t.me)',
  messenger: 'кнопка «Facebook» — Messenger (m.me)',
  facebook: 'страница Facebook в подвале (facebook.com)',
  instagram: 'Instagram в подвале (instagram.com)',
};

export const HELP_TEXT = [
  'Ссылки лендинга partner-melbet.com',
  '',
  '/links — какие ссылки сейчас на сайте',
  '/setlink <ключ> <ссылка> — поменять',
  '/resetlink <ключ> — вернуть ссылку из сборки',
  '',
  'Ключи:',
  ...LINK_KEYS.map((k) => `${k} — ${KEY_HINTS[k]}`),
  '',
  'Пример: /setlink messenger https://m.me/123456789',
  'На сайте новая ссылка появится в течение ~1 минуты.',
].join('\n');

export function parseAdminIds(raw: string | undefined): Set<number> {
  const ids = new Set<number>();
  for (const part of (raw ?? '').split(/[\s,;]+/)) {
    if (/^\d{1,15}$/.test(part)) ids.add(Number(part));
  }
  return ids;
}

function isLinkKey(value: string): value is LinkKey {
  return (LINK_KEYS as readonly string[]).includes(value);
}

function formatTime(ms: number): string {
  // Время по Москве: так его видит команда.
  const d = new Date(ms + 3 * 3600 * 1000);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} МСК`;
}

export type BuildLinks = Partial<Record<LinkKey, string>>;

function decodeAttr(v: string): string {
  return v.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

/**
 * Ссылки «из сборки» — те, что зашиты в HTML страницы (KV-подмена делается уже в браузере).
 * Берём первую ссылку <a data-live-link="ключ" href="…"> на каждый ключ, у бота без ?start=.
 */
export function extractBuildLinks(html: string): BuildLinks {
  const out: BuildLinks = {};
  for (const tag of html.match(/<a\b[^>]*>/gi) ?? []) {
    const key = /\sdata-live-link="([a-z_]+)"/.exec(tag)?.[1] ?? '';
    const href = /\shref="([^"]*)"/.exec(tag)?.[1];
    if (!isLinkKey(key) || href === undefined || out[key] !== undefined) continue;
    let url = decodeAttr(href);
    if (key === 'telegram_bot') url = url.replace(/\?.*$/, '');
    if (/^https:\/\//.test(url) && url.length <= 300) out[key] = url;
  }
  return out;
}

/** Скачать главную сайта и вытащить ссылки из сборки. Ошибка сети — пустой результат. */
export async function fetchBuildLinks(siteUrl: string | undefined, fetchImpl: FetchLike): Promise<BuildLinks> {
  let origin = '';
  try {
    const parsed = new URL((siteUrl ?? '').trim());
    if (parsed.protocol === 'https:') origin = parsed.origin;
  } catch {
    /* не задан или кривой адрес */
  }
  if (origin === '') return {};
  try {
    const res = await fetchImpl(`${origin}/`, { method: 'GET', signal: AbortSignal.timeout(4000) });
    if (res.status !== 200) return {};
    const html = (await res.text()).slice(0, 2_000_000);
    return extractBuildLinks(html);
  } catch {
    return {};
  }
}

/** Ответ бота на команду (чистая логика, без сети — её гоняют юнит-тесты). */
export async function answerCommand(
  text: string,
  fromId: number,
  kv: LinksKv,
  now: number,
  loadBuildLinks: () => Promise<BuildLinks> = async () => ({}),
): Promise<string> {
  const [rawCommand = '', ...args] = text.trim().split(/\s+/);
  const command = rawCommand.toLowerCase().replace(/@\w+$/, '');

  if (command === '/links') {
    const [rec, build] = await Promise.all([readLinksRecord(kv), loadBuildLinks()]);
    const blocks = LINK_KEYS.map((k) => {
      const url = rec.links[k];
      const change = rec.changes[k];
      if (url) {
        return `${k}: ${url}\n   ✏️ изменено: ${change ? `${change.by}, ${formatTime(change.at)}` : 'вручную'}`;
      }
      const fromBuild = build[k];
      const reset = change ? ` (сброшено ${change.by}, ${formatTime(change.at)})` : '';
      return fromBuild
        ? `${k}: ${fromBuild}\n   как в сборке${reset}`
        : `${k}: — как в сборке (сайт не ответил, адрес не узнал)${reset}`;
    });
    return ['Текущие ссылки на сайте:', '', blocks.join('\n\n')].join('\n');
  }

  if (command === '/setlink') {
    const key = (args[0] ?? '').toLowerCase();
    const url = args[1] ?? '';
    if (!isLinkKey(key) || url === '') {
      return `Формат: /setlink <ключ> <ссылка>\nКлючи: ${LINK_KEYS.join(', ')}`;
    }
    const res = await setStoredLink(kv, key, url, fromId, now);
    if (!res.ok) {
      return `❌ Не сохранил: ${key} принимает только https-ссылки — ${KEY_HINTS[key]}. Ссылка на сайте не изменилась.`;
    }
    return `✅ ${key} → ${res.url}\nНа сайте через ~1 минуту.`;
  }

  if (command === '/resetlink') {
    const key = (args[0] ?? '').toLowerCase();
    if (!isLinkKey(key)) return `Формат: /resetlink <ключ>\nКлючи: ${LINK_KEYS.join(', ')}`;
    await resetStoredLink(kv, key, fromId, now);
    return `↩️ ${key}: вернул ссылку из сборки. На сайте через ~1 минуту.`;
  }

  return HELP_TEXT;
}

interface IncomingMessage {
  chatId: number;
  fromId: number;
  text: string;
}

function readMessage(raw: unknown): IncomingMessage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const msg = (raw as { message?: unknown }).message;
  if (typeof msg !== 'object' || msg === null) return null;
  const m = msg as { chat?: { id?: unknown; type?: unknown }; from?: { id?: unknown; is_bot?: unknown }; text?: unknown };
  if (m.chat?.type !== 'private') return null;
  if (typeof m.chat.id !== 'number' || typeof m.from?.id !== 'number' || m.from.is_bot === true) return null;
  if (typeof m.text !== 'string' || m.text.length > 1000) return null;
  return { chatId: m.chat.id, fromId: m.from.id, text: m.text };
}

const ok = (): Response => new Response(null, { status: 200 });

export async function handleLinksWebhook(
  request: Request,
  env: LinksBotEnv,
  deps: LinksBotDeps = {},
): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 });

  const secret = (env.LINKS_BOT_WEBHOOK_SECRET ?? '').trim();
  const presented = request.headers.get(SECRET_HEADER) ?? '';
  if (secret === '' || !timingSafeEqualStr(presented, secret)) return new Response(null, { status: 401 });

  const token = (env.LINKS_BOT_TOKEN ?? '').trim();
  const kv = env.LEADS;
  const admins = parseAdminIds(env.LINKS_BOT_ADMIN_IDS);
  if (token === '' || kv === undefined || admins.size === 0) return new Response(null, { status: 503 });

  const declared = Number(request.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > WEBHOOK_BODY_MAX_BYTES) return new Response(null, { status: 413 });

  let raw: unknown = null;
  try {
    const body = await request.text();
    if (body.length > WEBHOOK_BODY_MAX_BYTES) return new Response(null, { status: 413 });
    raw = JSON.parse(body) as unknown;
  } catch {
    return ok();
  }

  const msg = readMessage(raw);
  // Не админ, не личка, не текст — молчим и отвечаем Telegram 200, чтобы он не повторял.
  if (msg === null || !admins.has(msg.fromId)) return ok();

  try {
    const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
    const reply = await answerCommand(msg.text, msg.fromId, kv, (deps.now ?? Date.now)(), () =>
      fetchBuildLinks(env.MONITOR_TARGET_URL, fetchImpl),
    );
    await sendMessage({
      token,
      chatId: String(msg.chatId),
      text: reply,
      fetchImpl,
      apiBase: allowedApiBase(env.TG_API_BASE),
      timeoutMs: TELEGRAM_ATTEMPT_TIMEOUT_MS,
      parseMode: null,
    });
  } catch {
    /* сбой KV или Telegram: команда не прошла, админ повторит; Telegram повторять не нужно */
  }
  return ok();
}

/**
 * POST /admin/links-bot/webhook (под X-Bot-Admin-Token, см. admin.ts): привязать вебхук
 * админ-бота к этому воркеру и выставить ему меню команд. Вызывается один раз при
 * вооружении и после смены токена админ-бота.
 */
export async function registerLinksBot(
  request: Request,
  env: LinksBotEnv,
  deps: LinksBotDeps = {},
): Promise<Response> {
  const token = (env.LINKS_BOT_TOKEN ?? '').trim();
  const secret = (env.LINKS_BOT_WEBHOOK_SECRET ?? '').trim();
  const reply = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  if (token === '' || secret === '') {
    return reply({ ok: false, reason: 'LINKS_BOT_TOKEN или LINKS_BOT_WEBHOOK_SECRET не заданы' }, 503);
  }
  const origin = new URL(request.url).origin;
  const base = (allowedApiBase(env.TG_API_BASE) ?? 'https://api.telegram.org').replace(/\/+$/, '');
  const fetchImpl: FetchLike = deps.fetchImpl ?? ((url, init) => fetch(url, init));
  const call = async (method: string, params: Record<string, unknown>): Promise<{ ok: boolean; description: string }> => {
    try {
      const res = await fetchImpl(`${base}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(TELEGRAM_ATTEMPT_TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => null)) as { ok?: unknown; description?: unknown } | null;
      const description = typeof body?.description === 'string' ? body.description.split(token).join('«токен скрыт»') : '';
      return { ok: res.status === 200 && body?.ok === true, description };
    } catch (error) {
      return { ok: false, description: String(error).split(token).join('«токен скрыт»').slice(0, 300) };
    }
  };
  const webhook = await call('setWebhook', {
    url: `${origin}${LINKS_WEBHOOK_PATH}`,
    secret_token: secret,
    allowed_updates: ['message'],
    max_connections: 2,
    drop_pending_updates: true,
  });
  const commands = await call('setMyCommands', {
    commands: [
      { command: 'links', description: 'Текущие ссылки лендинга' },
      { command: 'setlink', description: 'Поменять ссылку: /setlink <ключ> <ссылка>' },
      { command: 'resetlink', description: 'Вернуть ссылку из сборки' },
      { command: 'help', description: 'Подсказка' },
    ],
  });
  return reply({ ok: webhook.ok && commands.ok, webhook, commands, url: `${origin}${LINKS_WEBHOOK_PATH}` });
}
