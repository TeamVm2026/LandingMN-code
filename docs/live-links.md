# Ссылки кнопок без правки кода — через админ-бота (MTV, 17.12.2026)

Куда ведут кнопки лендинга (бот Telegram, менеджер, Messenger, Facebook, Instagram),
меняется командой в Telegram-боте. Пересобирать и выкладывать сайт не нужно: новая
ссылка появляется у посетителей в течение ~1 минуты. Публичных документов нет —
команды принимаются только от Telegram ID из списка админов и только в личке.

## Для тех, кто меняет ссылки

Пишите админ-боту ссылок в личные сообщения:

| Команда                           | Что делает                                   |
|-----------------------------------|----------------------------------------------|
| `/links`                          | показать текущие ссылки и кто их менял       |
| `/setlink <ключ> <ссылка>`        | поменять ссылку                              |
| `/resetlink <ключ>`               | вернуть ссылку, вшитую в сайт при сборке     |

| Ключ               | Что это                       | Какие ссылки примет бот     |
|--------------------|-------------------------------|-----------------------------|
| `telegram_bot`     | бот в кнопках «Telegram»      | `https://t.me/…`            |
| `telegram_manager` | менеджер (подвал, страницы)   | `https://t.me/…`            |
| `messenger`        | кнопка «Facebook» (Messenger) | `https://m.me/…`            |
| `facebook`         | страница Facebook в подвале   | `https://facebook.com/…`    |
| `instagram`        | Instagram в подвале           | `https://instagram.com/…`   |

Пример: `/setlink messenger https://m.me/123456789`

- Только `https://` и только домен из таблицы выше — иначе бот ответит «❌ Не сохранил»,
  и на сайте ничего не изменится.
- У бота `?start=…` не пишите: метку атрибуции сайт подставляет сам.
- Если бота лендинга заблокировали: заведите нового в @BotFather и выполните
  `/setlink telegram_bot https://t.me/<новый_бот>` — все кнопки «Telegram» поведут туда.
  (Сам воркер нового бота подключает технарь — см. ниже.)
- Проверить, что сайт видит: `https://partner-melbet.com/api/links`.
- Бот ссылок недоступен? Запись лежит в Cloudflare → Workers KV → namespace журнала
  заявок → ключ `links_mtv`; её может поправить технарь с доступом к Cloudflare.

## Постоянная ссылка на бота: partner-melbet.com/go (MTV, 18.12.2026)

В рекламу, посты, описания профилей и сообщения агентам ставьте **не** `t.me/<бот>`,
а `https://partner-melbet.com/go`. Ссылка сразу перекидывает в текущего бота — того же,
что на кнопках сайта (`telegram_bot`). Заблокировали бота → `/setlink telegram_bot …`,
и все старые посты и реклама через минуту ведут на нового. Сайт посетитель не видит.

Метка источника (доходит до менеджера в заявке):

| Ссылка | Что получит бот |
|---|---|
| `/go` | источник `go` |
| `/go?src=fb` | источник `fb` |
| `/go?src=fb&c=winter` | источник `fb`, кампания `winter` |
| `/go?src=tt&lang=ru` | источник `tt`, бот отвечает по-русски |
| `/go?utm_source=fb&utm_campaign=winter` | то же, что `src`/`c` (метки как у лендинга) |
| `/go?start=1_fb_a_r` | готовая метка — как есть |

**Ставьте `/go` только вместо прямых ссылок `t.me/<бот>`.** Ссылки на сам лендинг
(`partner-melbet.com/?utm_…`) не меняйте: по `/go` человек не заходит на страницы,
и GA4 / Clarity такой визит не увидят — источник дойдёт только до бота и заявки.

Без `lang` язык берётся из настроек браузера (mn / ru / en, по умолчанию mn).
`dir=affiliate|bank|teamcash` — направление. Логика: `src/server/links/go.ts`,
функция: `functions/go.ts` (GET и HEAD → 302, `Cache-Control: no-store`, `noindex`).
Нет ссылки ни в KV, ни в сборке — ведёт на главную.

## Для технаря

Схема: админ-бот (`workers/bot/links-bot.ts`, тот же воркер `landingmn-bot`, отдельный
токен) → Cloudflare KV `LEADS`, ключ `links_mtv` (`src/server/links/store.ts`) →
`GET /api/links` (`functions/api/links.ts`, кеш 30 с) → скрипт на странице
(`src/scripts/live-links.ts`) подменяет href у элементов с `data-live-link`.
Ссылки из сборки (`PUBLIC_*`) остаются запасным вариантом. Белый список доменов
проверяется при записи, при отдаче и в браузере (`src/lib/live-links.ts`).

### Вооружение (один раз)

1. @BotFather → `/newbot` → получить токен админ-бота ссылок.
2. Узнать Telegram ID админов (числа; например через @userinfobot).
3. Секреты воркера бота:
   ```
   npx wrangler secret put LINKS_BOT_TOKEN          -c workers/bot/wrangler.jsonc
   npx wrangler secret put LINKS_BOT_WEBHOOK_SECRET -c workers/bot/wrangler.jsonc   # любая длинная случайная строка
   npx wrangler secret put LINKS_BOT_ADMIN_IDS      -c workers/bot/wrangler.jsonc   # "123456789,987654321"
   ```
4. Выложить воркер бота и сайт.
5. Привязать вебхук и меню команд:
   ```
   curl -X POST https://<воркер-бота>/admin/links-bot/webhook -H "X-Bot-Admin-Token: <BOT_ADMIN_TOKEN>"
   ```
   Ответ `"ok": true` — готово. Повторить после смены токена админ-бота.

### Поменять состав админов
`wrangler secret put LINKS_BOT_ADMIN_IDS -c workers/bot/wrangler.jsonc` — новый список целиком.

### Прочее
- Новая кнопка со «живой» ссылкой: атрибут `data-live-link="<ключ>"`.
  Новый ключ: `LINK_KEYS`, `ALLOWED_HOSTS` в `src/lib/live-links.ts` и `KEY_HINTS` в боте.
- Кнопка «Написать менеджеру» внутри бота лендинга пока берёт ссылку из переменной
  воркера: подключение её к хранилищу меняет утверждённый порядок конвейера бота
  (`tests/unit/bot-webhook.test.ts`) — отдельная задача.
- Вне Cloudflare (`astro preview`, тесты) `/api/links` даёт 404 — учтено в
  `scripts/lib/off-cloudflare.ts`.
- Тесты: `tests/unit/live-links.test.ts` (ссылки, хранилище, команды и доступ бота).

## Кнопка Facebook (Messenger)

- Ссылка на Messenger получает метку языка страницы: `?ref=lp_mn` / `lp_ru` / `lp_en`
  (`src/lib/live-links.ts`, `messengerHref`). При подмене ссылки через бота метка сохраняется,
  в сохранённой ссылке `?ref=` срезается — его ставит сам сайт.
- ManyChat (аккаунт «Partner MLB») ловит метки триггерами Messenger Ref URL, но Facebook часто
  теряет `ref` по дороге (проверено 22.12.2026: контакт приходит как «Direct»). Поэтому основной
  путь в ManyChat — выбор языка кнопками после «Начать»; метки — бонус, где дойдут.
- iPhone/iPad: `m.me` из браузера часто открывает страницу «скачайте Messenger» вместо
  приложения, а прямая ссылка на приложение (`fb-messenger://user-thread/<ID страницы>`) без
  установленного Messenger даёт ошибку Safari «адрес недействителен», и сайт не может заранее
  узнать, есть ли приложение. Поэтому на iOS по кнопке выезжает окошко
  (`src/components/MessengerAppSheet.astro`): «Открыть Messenger» — сразу чат в приложении
  (если не открылось за 3 секунды — обычная `m.me`), «У меня нет Messenger» — обычная `m.me`
  (страница Facebook с установкой). Логика — `src/lib/messenger-app-link.ts`,
  `src/scripts/messenger-app.ts`; тексты — `contact.messenger_sheet_*` в `src/i18n/*.json`.
  Работает только для ссылок вида `https://m.me/<числовой ID>`. Android и компьютеры — без изменений.
