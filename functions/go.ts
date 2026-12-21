/// <reference types="@cloudflare/workers-types" />

/**
 * GET /go — постоянная ссылка-переходник на текущего бота Telegram (MTV, 18.12.2026).
 * Логика и примеры ссылок — src/server/links/go.ts.
 *
 * Никогда не отвечает ошибкой: нет KV или сборка без кнопок — ведём на главную.
 */

import { readStoredLinks, type LinksKv } from '../src/server/links/store.ts';
import { extractBuildLinks, type LiveLinks } from '../src/lib/live-links.ts';
import { goTarget } from '../src/server/links/go.ts';
import { isCountableVisit, recordGoVisit } from '../src/server/links/go-stats.ts';
import { decodeStart } from '../src/lib/start-codec.ts';

interface GoEnv {
  LEADS?: LinksKv & { put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> };
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
}

/** Ссылки из сборки не меняются до следующей выкладки — читаем HTML один раз на изолят. */
let buildLinks: LiveLinks | null = null;

async function readBuildLinks(env: GoEnv, requestUrl: string): Promise<LiveLinks> {
  if (buildLinks !== null) return buildLinks;
  if (env.ASSETS === undefined) return {};
  try {
    const res = await env.ASSETS.fetch(new Request(new URL('/', requestUrl).toString()));
    if (res.status !== 200) return {};
    buildLinks = extractBuildLinks(await res.text());
    return buildLinks;
  } catch {
    return {};
  }
}

async function redirect(context: EventContext<GoEnv, string, unknown>): Promise<Response> {
  const { request, env } = context;
  const [stored, build] = await Promise.all([
    env.LEADS === undefined ? Promise.resolve<LiveLinks>({}) : readStoredLinks(env.LEADS).catch(() => ({})),
    readBuildLinks(env, request.url),
  ]);
  const location = goTarget(request.url, request.headers.get('accept-language'), stored, build);
  // Статистика для /stats в админ-боте: в фоне, после ответа, и только для людей.
  // Любая ошибка здесь не влияет на переход (recordGoVisit не бросает).
  const kv = env.LEADS;
  if (kv !== undefined && isCountableVisit(request.method, request.headers.get('user-agent'))) {
    const start = new URL(location).searchParams.get('start');
    const source = start === null ? null : decodeStart(start)?.source ?? null;
    if (source !== null) context.waitUntil(recordGoVisit(kv, source, Date.now()));
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      // Ссылку меняют через бота — браузер и Cloudflare не должны запоминать старую.
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}

export const onRequestGet: PagesFunction<GoEnv> = (context) => redirect(context);
// HEAD шлют превью ссылок (Telegram, Facebook) и проверялки — отвечаем тем же редиректом.
export const onRequestHead: PagesFunction<GoEnv> = (context) => redirect(context);
