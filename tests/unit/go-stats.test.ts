import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GO_STATS_DAILY_WRITE_CAP, dayKey, dayOf, formatGoStats, isCountableVisit, readGoStats, recordGoVisit,
} from '../../src/server/links/go-stats.ts';
import { answerCommand } from '../../workers/bot/links-bot.ts';

function memKv() {
  const m = new Map<string, string>();
  const ttl = new Map<string, number | undefined>();
  return {
    m, ttl,
    async get(k: string, _t: 'json') { const v = m.get(k); return v === undefined ? null : JSON.parse(v); },
    async put(k: string, v: string, o?: { expirationTtl?: number }) { m.set(k, v); ttl.set(k, o?.expirationTtl); },
  };
}
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 21, 8, 0); // 16:00 в Улан-Баторе

test('день — по Улан-Батору (UTC+8)', () => {
  assert.equal(dayOf(Date.UTC(2026, 11, 21, 15, 59)), '2026-12-21');
  assert.equal(dayOf(Date.UTC(2026, 11, 21, 16, 1)), '2026-12-22');
  assert.equal(dayKey(T0), 'go_stats_mtv:2026-12-21');
});

test('считаем только людей и только GET', () => {
  const chrome = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
  assert.equal(isCountableVisit('GET', chrome), true);
  assert.equal(isCountableVisit('HEAD', chrome), false);
  for (const ua of ['facebookexternalhit/1.1', 'TelegramBot (like TwitterBot)', 'WhatsApp/2.23', 'curl/8.4', '', null]) {
    assert.equal(isCountableVisit('GET', ua), false, String(ua));
  }
});

test('счётчики: по дням и источникам, сводка 1/7/30 дней', async () => {
  const kv = memKv();
  await recordGoVisit(kv, 'fb', T0);
  await recordGoVisit(kv, 'fb', T0);
  await recordGoVisit(kv, 'ig', T0 - 3 * DAY);
  await recordGoVisit(kv, 'go', T0 - 20 * DAY);
  await recordGoVisit(kv, 'tt', T0 - 31 * DAY); // за пределами 30 дней
  await recordGoVisit(kv, 'Bad Source!', T0);
  assert.equal(kv.ttl.get(dayKey(T0)), 40 * 24 * 60 * 60);
  const st = await readGoStats(kv, T0);
  assert.deepEqual({ today: st.today, week: st.week, month: st.month, capped: st.capped }, { today: 3, week: 4, month: 5, capped: false });
  assert.deepEqual(st.sources, [['fb', 2], ['go', 1], ['ig', 1], ['other', 1]]);
  const text = formatGoStats(st);
  assert.match(text, /Сегодня: 3\n7 дней: 4\n30 дней: 5/);
  assert.match(text, /fb — 2/);
  assert.match(text, /go \(без метки\) — 1/);
});

test('потолок записей в день: дальше не пишем, в сводке «+»', async () => {
  const kv = memKv();
  kv.m.set(dayKey(T0), JSON.stringify({ t: GO_STATS_DAILY_WRITE_CAP, s: { fb: GO_STATS_DAILY_WRITE_CAP } }));
  assert.equal(await recordGoVisit(kv, 'fb', T0), 'capped');
  let writes = 0; const put = kv.put.bind(kv); kv.put = async (k, v, o) => { writes++; return put(k, v, o); };
  assert.equal(await recordGoVisit(kv, 'fb', T0), 'capped');
  assert.equal(writes, 0, 'после пометки «упёрлись» больше не пишем вообще');
  const st = await readGoStats(kv, T0);
  assert.equal(st.capped, true);
  assert.match(formatGoStats(st), /7 дней: 200\+/);
});

test('ошибки хранилища не бросают и не ломают переход', async () => {
  const broken = { async get() { throw new Error('kv down'); }, async put() { throw new Error('kv down'); } };
  assert.equal(await recordGoVisit(broken, 'fb', T0), 'failed');
  const st = await readGoStats(broken, T0);
  assert.equal(st.month, 0);
  assert.equal(formatGoStats(st), 'Переходов по /go за 30 дней пока не было.');
});

test('/stats в админ-боте', async () => {
  const kv = memKv();
  assert.match(await answerCommand('/stats', 1, kv, T0), /пока не было/);
  await recordGoVisit(kv, 'fb', T0);
  assert.match(await answerCommand('/stats@Landing_Links_bot', 1, kv, T0), /Сегодня: 1/);
});
