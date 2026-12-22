import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messengerHref, nextHref, sanitizeLinks, validateLink } from '../../src/lib/live-links.ts';
import { LINKS_KV_KEY, readStoredLinks, resetStoredLink, setStoredLink } from '../../src/server/links/store.ts';
import { answerCommand, handleLinksWebhook, parseAdminIds, LINKS_WEBHOOK_PATH } from '../../workers/bot/links-bot.ts';

function memoryKv(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    async get(key: string, type: 'json'): Promise<unknown> {
      void type;
      const v = data.get(key);
      return v === undefined ? null : (JSON.parse(v) as unknown);
    },
    async put(key: string, value: string): Promise<void> {
      data.set(key, value);
    },
  };
}

// ── Проверка ссылок ──────────────────────────────────────────────────────────

test('годные ссылки по каждому ключу принимаются', () => {
  assert.equal(validateLink('telegram_bot', 'https://t.me/new_mn_bot'), 'https://t.me/new_mn_bot');
  assert.equal(validateLink('telegram_manager', ' https://t.me/New_Manager '), 'https://t.me/New_Manager');
  assert.equal(validateLink('messenger', 'https://m.me/123456789'), 'https://m.me/123456789');
  assert.equal(validateLink('facebook', 'https://facebook.com/melbet.mn'), 'https://facebook.com/melbet.mn');
  assert.equal(validateLink('instagram', 'https://www.instagram.com/melbet_mn'), 'https://www.instagram.com/melbet_mn');
});

test('чужой домен, http, пустой путь, javascript: и логин в адресе отбрасываются', () => {
  assert.equal(validateLink('telegram_bot', 'https://evil.example/t.me/bot'), null);
  assert.equal(validateLink('telegram_manager', 'http://t.me/Manager'), null);
  assert.equal(validateLink('messenger', 'https://m.me/'), null);
  assert.equal(validateLink('facebook', 'javascript:alert(1)'), null);
  assert.equal(validateLink('instagram', 'https://user:pass@instagram.com/x'), null);
  assert.equal(validateLink('instagram', 'не ссылка'), null);
});

test('ссылка на Telegram в ключе Facebook не принимается (белый список по ключу)', () => {
  assert.equal(validateLink('facebook', 'https://t.me/some_bot'), null);
  assert.equal(validateLink('messenger', 'https://facebook.com/page'), null);
});

test('?start= в ссылке бота срезается — его подставляет сайт', () => {
  assert.equal(validateLink('telegram_bot', 'https://t.me/x_bot?start=hack'), 'https://t.me/x_bot');
});

test('подмена ссылки бота сохраняет ?start= атрибуции со старой ссылки', () => {
  assert.equal(
    nextHref('telegram_bot', 'https://t.me/melbet_mn_bot?start=1__x_m', { telegram_bot: 'https://t.me/new_mn_bot' }),
    'https://t.me/new_mn_bot?start=1__x_m',
  );
  assert.equal(nextHref('telegram_bot', 'https://t.me/old_bot', { telegram_bot: 'https://t.me/new_bot' }), 'https://t.me/new_bot');
});

test('нет ссылки — href не трогается', () => {
  assert.equal(nextHref('messenger', 'https://m.me/1300734666453982', {}), 'https://m.me/1300734666453982');
});

test('sanitizeLinks пропускает только проверенные значения', () => {
  assert.deepEqual(
    sanitizeLinks({ messenger: 'https://m.me/1', facebook: 'https://evil.example/x', extra: 'https://t.me/x', instagram: 5 }),
    { messenger: 'https://m.me/1' },
  );
  assert.deepEqual(sanitizeLinks(null), {});
  assert.deepEqual(sanitizeLinks(['https://m.me/1']), {});
});

// ── Хранилище ────────────────────────────────────────────────────────────────

test('хранилище: запись, чтение, сброс; кто и когда менял — запоминается', async () => {
  const kv = memoryKv();
  assert.deepEqual(await readStoredLinks(kv), {});
  const res = await setStoredLink(kv, 'messenger', 'https://m.me/42', 111, 1_000);
  assert.equal(res.ok, true);
  assert.deepEqual(await readStoredLinks(kv), { messenger: 'https://m.me/42' });
  const stored = JSON.parse(kv.data.get(LINKS_KV_KEY) ?? '{}') as { changes: Record<string, unknown> };
  assert.deepEqual(stored.changes.messenger, { at: 1_000, by: 111 });
  await resetStoredLink(kv, 'messenger', 222, 2_000);
  assert.deepEqual(await readStoredLinks(kv), {});
});

test('хранилище: невалидная ссылка не пишется', async () => {
  const kv = memoryKv();
  const res = await setStoredLink(kv, 'facebook', 'https://evil.example/x', 1, 1);
  assert.deepEqual(res, { ok: false, reason: 'bad-url' });
  assert.equal(kv.data.size, 0);
});

test('хранилище: битая или подменённая запись в KV не попадает на сайт', async () => {
  const kv = memoryKv({ [LINKS_KV_KEY]: JSON.stringify({ links: { messenger: 'https://evil.example/x', instagram: 'https://instagram.com/ok' } }) });
  assert.deepEqual(await readStoredLinks(kv), { instagram: 'https://instagram.com/ok' });
  const broken = { get: async () => { throw new Error('KV down'); }, put: async () => {} };
  assert.deepEqual(await readStoredLinks(broken), {});
});

// ── Админ-бот ────────────────────────────────────────────────────────────────

test('список админов разбирается из строки, мусор игнорируется', () => {
  assert.deepEqual([...parseAdminIds(' 123, 456;789 abc -1 ')], [123, 456, 789]);
  assert.equal(parseAdminIds(undefined).size, 0);
});

test('команды бота: /setlink, /links, /resetlink, ошибка формата, подсказка', async () => {
  const kv = memoryKv();
  assert.match(await answerCommand('/setlink messenger https://m.me/42', 7, kv, 0), /^✅ messenger → https:\/\/m\.me\/42/);
  assert.match(await answerCommand('/setlink facebook https://t.me/x', 7, kv, 0), /^❌ Не сохранил/);
  assert.match(await answerCommand('/setlink', 7, kv, 0), /^Формат: \/setlink/);
  assert.match(await answerCommand('/setlink whatsapp https://wa.me/1', 7, kv, 0), /^Формат/);
  const build = async () => ({ facebook: 'https://facebook.com/page', instagram: 'https://www.instagram.com/x' });
  const list = await answerCommand('/links@LinksBot', 7, kv, 0, build);
  assert.match(list, /messenger: https:\/\/m\.me\/42\n {3}✏️ изменено: 7,/);
  assert.match(list, /facebook: https:\/\/facebook\.com\/page\n {3}как в сборке/);
  assert.match(list, /telegram_bot: — как в сборке \(сайт не ответил/);
  assert.match(await answerCommand('/resetlink messenger', 7, kv, 0), /^↩️ messenger/);
  assert.deepEqual(await readStoredLinks(kv), {});
  assert.match(await answerCommand('привет', 7, kv, 0), /\/setlink <ключ> <ссылка>/);
});

function update(fromId: number, text: string, chatType = 'private') {
  return JSON.stringify({ update_id: 1, message: { message_id: 1, from: { id: fromId, is_bot: false }, chat: { id: fromId, type: chatType }, text } });
}

function webhookRequest(body: string, secret = 's3cret') {
  return new Request(`https://bot.example${LINKS_WEBHOOK_PATH}`, {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': secret, 'content-type': 'application/json' },
    body,
  });
}

function env(kv: ReturnType<typeof memoryKv>) {
  return { LEADS: kv, LINKS_BOT_TOKEN: 'TOKEN123', LINKS_BOT_WEBHOOK_SECRET: 's3cret', LINKS_BOT_ADMIN_IDS: '100,200' };
}

function recordingFetch() {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    sent.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };
  return { sent, fetchImpl };
}

test('вебхук: админ в личке меняет ссылку и получает ответ', async () => {
  const kv = memoryKv();
  const { sent, fetchImpl } = recordingFetch();
  const res = await handleLinksWebhook(webhookRequest(update(100, '/setlink instagram https://instagram.com/new')), env(kv), { fetchImpl, now: () => 5 });
  assert.equal(res.status, 200);
  assert.deepEqual(await readStoredLinks(kv), { instagram: 'https://instagram.com/new' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.body.chat_id, '100');
  assert.match(String(sent[0]?.body.text), /^✅ instagram/);
});

test('вебхук: НЕ админ ничего не может и не получает ответа', async () => {
  const kv = memoryKv();
  const { sent, fetchImpl } = recordingFetch();
  const res = await handleLinksWebhook(webhookRequest(update(999, '/setlink instagram https://instagram.com/new')), env(kv), { fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(kv.data.size, 0);
  assert.equal(sent.length, 0);
});

test('вебхук: команда админа в группе игнорируется', async () => {
  const kv = memoryKv();
  const { sent, fetchImpl } = recordingFetch();
  await handleLinksWebhook(webhookRequest(update(100, '/setlink instagram https://instagram.com/new', 'group')), env(kv), { fetchImpl });
  assert.equal(kv.data.size, 0);
  assert.equal(sent.length, 0);
});

test('вебхук: без верного секрета — 401, ничего не меняется', async () => {
  const kv = memoryKv();
  const { sent, fetchImpl } = recordingFetch();
  const res = await handleLinksWebhook(webhookRequest(update(100, '/setlink instagram https://instagram.com/new'), 'wrong'), env(kv), { fetchImpl });
  assert.equal(res.status, 401);
  assert.equal(kv.data.size, 0);
  assert.equal(sent.length, 0);
});

test('вебхук: не настроен (нет списка админов) — 503', async () => {
  const kv = memoryKv();
  const res = await handleLinksWebhook(webhookRequest(update(100, '/links')), { ...env(kv), LINKS_BOT_ADMIN_IDS: '' });
  assert.equal(res.status, 503);
});

test('ссылки из сборки: берутся из HTML страницы, у бота без ?start=, только https', async () => {
  const { extractBuildLinks, fetchBuildLinks } = await import('../../workers/bot/links-bot.ts');
  const html = [
    '<form data-live-link="telegram_bot" data-repeat-href="https://t.me/evil">',
    '<a class="b" data-live-link="telegram_bot" href="https://t.me/real_bot?start=1__x_m&amp;y=2">',
    '<a href="https://t.me/second" data-live-link="telegram_bot">',
    '<a data-live-link="messenger" href="https://m.me/42">',
    '<a data-live-link="facebook" href="javascript:alert(1)">',
    '<a data-live-link="whatsapp" href="https://wa.me/1">',
  ].join('\n');
  assert.deepEqual(extractBuildLinks(html), { telegram_bot: 'https://t.me/real_bot?y=2', messenger: 'https://m.me/42' });
  const calls: string[] = [];
  const fake = async (url: string) => { calls.push(url); return new Response(html, { status: 200 }); };
  assert.deepEqual(await fetchBuildLinks('https://site.example/some/path', fake), { telegram_bot: 'https://t.me/real_bot?y=2', messenger: 'https://m.me/42' });
  assert.deepEqual(calls, ['https://site.example/']);
  assert.deepEqual(await fetchBuildLinks('http://site.example', fake), {});
  assert.deepEqual(await fetchBuildLinks(undefined, fake), {});
  assert.deepEqual(await fetchBuildLinks('https://site.example', async () => { throw new Error('down'); }), {});
});

test('Messenger: ссылка получает ?ref=lp_<язык> для ManyChat', () => {
  assert.equal(messengerHref('https://m.me/1300734666453982', 'mn'), 'https://m.me/1300734666453982?ref=lp_mn');
  assert.equal(messengerHref('https://m.me/1300734666453982', 'ru'), 'https://m.me/1300734666453982?ref=lp_ru');
  assert.equal(messengerHref('https://m.me/1300734666453982?ref=old', 'en'), 'https://m.me/1300734666453982?ref=lp_en');
  assert.equal(messengerHref('не ссылка', 'en'), 'не ссылка');
});

test('Messenger: ?ref= срезается при сохранении и переносится при подмене из бота', () => {
  assert.equal(validateLink('messenger', 'https://m.me/999?ref=hack'), 'https://m.me/999');
  assert.equal(
    nextHref('messenger', 'https://m.me/1300734666453982?ref=lp_ru', { messenger: 'https://m.me/999' }),
    'https://m.me/999?ref=lp_ru',
  );
  assert.equal(nextHref('messenger', 'https://m.me/1?ref=lp_mn', {}), 'https://m.me/1?ref=lp_mn');
});
