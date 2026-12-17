/// <reference types="@cloudflare/workers-types" />

/**
 * GET /api/links — актуальные ссылки кнопок лендинга (MTV, 17.12.2026).
 *
 * Ссылки задаются через админ-бота в Telegram (workers/bot/links-bot.ts) и лежат в
 * Cloudflare KV (ключ links_mtv в namespace LEADS, см. src/server/links/store.ts).
 * Никаких публичных документов: менять могут только Telegram ID из списка админов.
 *
 * Функция НИКОГДА не отвечает ошибкой: нет KV, пустая или битая запись — отдаём {}
 * и кнопки остаются со ссылками из сборки. Каждая ссылка ещё раз проверяется по
 * белому списку доменов (src/lib/live-links.ts).
 */

import { readStoredLinks, type LinksKv } from '../../src/server/links/store.ts';
import type { LiveLinks } from '../../src/lib/live-links.ts';

interface LinksEnv {
  LEADS?: LinksKv;
}

/** Сколько секунд держим ответ в кеше Cloudflare и браузера. KV и сам расходится по миру ~до минуты. */
const CACHE_SECONDS = 30;

function json(links: LiveLinks): Response {
  return new Response(JSON.stringify({ links }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${CACHE_SECONDS}`,
    },
  });
}

export const onRequestGet: PagesFunction<LinksEnv> = async (context) => {
  const kv = context.env.LEADS;
  if (kv === undefined) return json({});

  // Кеш на краю Cloudflare: чтение KV не на каждый заход.
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const cacheKey = new Request(new URL('/api/links', context.request.url).toString());
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }

  const response = json(await readStoredLinks(kv));
  if (cache) context.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
};
