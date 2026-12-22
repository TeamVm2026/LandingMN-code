import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isIOSDevice, messengerAppLink } from '../../src/lib/messenger-app-link.ts';

test('iOS: iPhone, iPad, iPadOS (MacIntel + сенсор); Android и компьютер — нет', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1';
  const crios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 CriOS/131.0 Mobile/15E148 Safari/604.1';
  const android = 'Mozilla/5.0 (Linux; Android 14; 23013RK75C) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.2 Safari/605.1.15';
  const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
  assert.equal(isIOSDevice(iphone, 'iPhone', 5), true);
  assert.equal(isIOSDevice(crios, 'iPhone', 5), true);
  assert.equal(isIOSDevice(mac, 'MacIntel', 5), true); // iPadOS в режиме «как на компьютере»
  assert.equal(isIOSDevice(mac, 'MacIntel', 0), false); // настоящий Mac
  assert.equal(isIOSDevice(android, 'Linux armv8l', 5), false);
  assert.equal(isIOSDevice(win, 'Win32', 0), false);
});

test('ссылка на приложение только для m.me/<числовой ID>', () => {
  assert.equal(messengerAppLink('https://m.me/1300734666453982?ref=lp_mn'), 'fb-messenger://user-thread/1300734666453982');
  assert.equal(messengerAppLink('https://www.m.me/1300734666453982/'), 'fb-messenger://user-thread/1300734666453982');
  assert.equal(messengerAppLink('https://m.me/SomePageName'), null);
  assert.equal(messengerAppLink('http://m.me/1300734666453982'), null);
  assert.equal(messengerAppLink('https://evil.example/1300734666453982'), null);
  assert.equal(messengerAppLink('https://m.me/PLACEHOLDER_FB_PAGE'), null);
  assert.equal(messengerAppLink('не ссылка'), null);
});
