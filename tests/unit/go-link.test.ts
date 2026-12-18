import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goStartPayload, goTarget } from '../../src/server/links/go.ts';
import { decodeStart } from '../../src/lib/start-codec.ts';
import { extractBuildLinks } from '../../src/lib/live-links.ts';

const SITE = 'https://partner-melbet.com';
const build = { telegram_bot: 'https://t.me/melbet_mn_bot' };
const stored = { telegram_bot: 'https://t.me/new_bot' };
const p = (q: string) => new URLSearchParams(q);

test('/go: ссылка из бота сильнее сборки, без ссылок — на главную', () => {
  assert.equal(goTarget(`${SITE}/go`, null, stored, build), 'https://t.me/new_bot?start=1_go_x_m');
  assert.equal(goTarget(`${SITE}/go`, null, {}, build), 'https://t.me/melbet_mn_bot?start=1_go_x_m');
  assert.equal(goTarget(`${SITE}/go`, null, {}, {}), `${SITE}/`);
  // Чужой домен в хранилище не проходит, берём сборку.
  assert.equal(goTarget(`${SITE}/go`, null, { telegram_bot: 'https://evil.example/x' }, build), 'https://t.me/melbet_mn_bot?start=1_go_x_m');
  assert.equal(goTarget(`${SITE}/go`, null, { telegram_bot: 'javascript:alert(1)' }, {}), `${SITE}/`);
});

test('/go: метка источника в формате основного бота', () => {
  assert.equal(goStartPayload(p(''), null), '1_go_x_m');
  assert.equal(goStartPayload(p('src=FB Ads&c=Winter 2027'), null), '1_fb-ads_x_m_winter-2027');
  assert.equal(goStartPayload(p('start=1_fb_a_r'), null), '1_fb_a_r');
  assert.equal(goStartPayload(p('utm_source=facebook&utm_campaign=Winter&utm_medium=cpc'), null), '1_facebook_x_m_winter');
  assert.equal(goStartPayload(p('src=ig&utm_source=facebook'), null), '1_ig_x_m');
  assert.equal(goStartPayload(p('start=fb_ads'), null), '1_fb-ads_x_m');
  assert.equal(goStartPayload(p('lang=ru&dir=bank'), null), '1_go_b_r');
  assert.equal(goStartPayload(p(''), 'ru-RU,ru;q=0.9,en;q=0.8'), '1_go_x_r');
  assert.equal(goStartPayload(p(''), 'de-DE, en;q=0.5'), '1_go_x_e');
  assert.equal(goStartPayload(p('lang=xx&dir=evil'), 'fr'), '1_go_x_m');
  // Мусор и слишком длинные значения обрезаются, метка всегда валидна для бота.
  for (const q of ['src=' + 'а'.repeat(50), 'src=<script>&c=' + 'x'.repeat(99), 'start=' + '9'.repeat(200)]) {
    assert.notEqual(decodeStart(goStartPayload(p(q), null)), null, q);
  }
});

test('/go: метка не ломает ссылку бота с другими параметрами', () => {
  const t = goTarget(`${SITE}/go?src=tt`, null, { telegram_bot: 'https://t.me/bot?start=old&x=1' }, {});
  const u = new URL(t);
  assert.equal(u.searchParams.get('start'), '1_tt_x_m');
  assert.equal(u.searchParams.get('x'), '1');
});

test('extractBuildLinks: ссылки из HTML проверяются по белому списку', () => {
  const html = '<a data-live-link="instagram" href="https://evil.example/x"><a data-live-link="instagram" href="https://instagram.com/ok">';
  assert.deepEqual(extractBuildLinks(html), { instagram: 'https://instagram.com/ok' });
});
