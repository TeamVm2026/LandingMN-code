/**
 * Подмена ссылок кнопок на актуальные из /api/links (см. src/lib/live-links.ts).
 * Работает поверх ссылок из сборки: не ответил сервер, ответил пусто или с ошибкой —
 * ничего не трогаем. Запрос маленький и идёт сразу, не дожидаясь аналитики.
 */
import { LINK_KEYS, nextHref, sanitizeLinks, type LinkKey } from '../lib/live-links.ts';

const REQUEST_TIMEOUT_MS = 4000;

function isLinkKey(value: string | undefined): value is LinkKey {
  return value !== undefined && (LINK_KEYS as readonly string[]).includes(value);
}

export function applyLiveLinks(): void {
  if (document.querySelector('[data-live-link]') === null || typeof fetch !== 'function') return;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : 0;

  fetch('/api/links', { credentials: 'omit', signal: controller?.signal })
    .then((res) => (res.ok ? res.json() : null))
    .then((body: unknown) => {
      const links = sanitizeLinks((body as { links?: unknown } | null)?.links);
      if (Object.keys(links).length === 0) return;
      // Ищем кнопки в момент ответа, а не при старте: за это время могли появиться
      // новые (панель «вы уже оставляли заявку» строится сразу после загрузки).
      document.querySelectorAll<HTMLElement>('[data-live-link]').forEach((el) => {
        const key = el.dataset.liveLink;
        if (!isLinkKey(key)) return;
        // data-live-link-attrs: ссылка лежит не в href, а в атрибутах, из которых её
        // потом берёт другой скрипт (форма заявки: кнопка «написать» после отправки).
        const attrs = (el.dataset.liveLinkAttrs ?? '').split(/\s+/).filter(Boolean);
        if (attrs.length > 0) {
          for (const attr of attrs) {
            const current = el.getAttribute(attr);
            if (current !== null) el.setAttribute(attr, nextHref(key, current, links));
          }
          return;
        }
        if (el instanceof HTMLAnchorElement) {
          const next = nextHref(key, el.href, links);
          if (next !== el.href) el.href = next;
        }
      });
    })
    .catch(() => {
      /* сеть, таймаут, не JSON — остаются ссылки из сборки */
    })
    .finally(() => {
      if (timer) clearTimeout(timer);
    });
}
