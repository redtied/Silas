<a id="en"></a>

<div align="center">

<img src="build/icon.png" width="112" alt="Silas">

# Silas

**English** | [Русский](#ru)

**A browser with as many profiles as you need. Free.**

Anti-detect with unlimited free profiles · no cloud · no telemetry · open source

</div>

---

## What it is, and who it's for

Silas is a private anti-detect browser for anyone who keeps several accounts apart: different shops, clients,
ad accounts, work and personal. Every profile gets its own cookies, its own fingerprint and its own proxy or
VPN, so accounts don't get glued together by a shared address or a shared set of traits.

It is an Electron app: Chromium comes ready-made, and we write only our own layer on top (profiles,
fingerprint, blocking, interface). The core is free and has **no limit on the number of profiles** — that is
the main difference from the paid anti-detect browsers. Pro is optional conveniences on top (see below).

---

## Why it exists

If you run more than one account, you know the price: the popular anti-detect browsers cap the free tier at
a handful of profiles (see the table) and ask for a paid plan beyond that. As far as we know, those tools run
every profile as a separate browser instance, which is why a low-end computer can't keep a dozen of them open.

Silas is built differently. A profile is an isolated context **inside one browser**: its own cookies, its own
storage, its own cache, its own fingerprint, its own proxy. That is why you can keep **as many as you like**.

| Free profiles | Silas | [Dolphin Anty](https://dolphin-anty.com) | [GoLogin](https://gologin.com) | [AdsPower](https://www.adspower.com) | [Incogniton](https://incogniton.com) |
|---|---|---|---|---|---|
| Limit | **unlimited** | 5 | 3 | 2–5 | 10 |

The figures for the others are the free-tier limits from their public pricing pages as we read them on
13 November 2026. Plans change, so check the vendor's page before you decide.

There is a paid tier — see Pro below — but **the number of profiles is never limited there either**. You pay
for conveniences, not for the right to use your own browser.

---

## What already works

**Profiles.** Unlimited, each with its own fingerprint, proxy, color tag and avatar; groups, search, an
"All profiles" manager, cloning, scheduled backups, and a rule for "which site opens in which profile". A
profile is a partition inside one app, so you can **store** as many as you like; on an 8 GB machine roughly
5–15 can be **live at once**, and tabs you aren't using are put to sleep.

**Fingerprint.** User-Agent, Client Hints, `navigator.userAgentData`, platform, screen, CPU cores, memory, GPU,
canvas, WebGL, timezone, language and geolocation — as one consistent set. Two modes: "Privacy" (one
fingerprint like everyone else's, you dissolve into the crowd) and "Anti-detect" (a realistic fingerprint of
its own for every profile). Any field can be set by hand, and the screen shows right away **whether it all adds
up to one machine** — a mismatch is more dangerous than no spoofing at all.

**Network.** A proxy per profile (HTTP and SOCKS5, with login and password), a proxy library with bulk import
and bulk checking, timezone and language set automatically to match the proxy's country, and WebRTC that does
not leak local addresses. **If the proxy dies, the page will not open directly**: your real address is never
exposed.

**VPN per profile (Pro).** Paste a WireGuard config from any provider and the tunnel comes up **inside the
browser**, in user space, through a small helper ([wireproxy](https://github.com/windtf/wireproxy), MIT):
each profile gets its own tunnel and its own exit. No administrator rights, and the system network is not
touched. For the profile it works like a proxy, with the same protection — if the tunnel dies, the page won't
open directly. The traffic goes through your VPN provider, never through us.

**Memory.** Tabs you are not using fall asleep: the page is closed completely together with its process, while
the tab stays in place — click it and it returns right where it was. Profiles sleep the same way. Measured on
ten live profiles: **1.4–1.8 GB → 421 MB** after the tabs went to sleep, all profiles still in place.

**Blocking.** Ads and trackers are cut both at the network level and cosmetically, in both fingerprint modes,
on by default. Filter lists: EasyList, EasyPrivacy and the uBlock Origin lists, plus RU AdList for
Russian-language sites. A broken site is fixed with a per-domain exception (a bar in the header offers it), not
by switching protection off entirely.

**Wallet without extensions.** Wallet extensions such as MetaMask and Phantom **do not work in Electron**, and
that is not something our code can fix: Phantom's service worker is an ES module, which the Chromium inside
Electron does not register at all, and MetaMask's worker starts but crashes on a missing `chrome.windows`.
So the Silas wallet works through WalletConnect: a site sees an ordinary `window.ethereum`, and you sign **on
your phone**, in your own wallet. The private key never lives in the browser. It is off by default and
switched on per profile, because `window.ethereum` is itself a visible sign that you have a wallet. Read-only
requests (balance, contract calls) go to a public node through the profile's proxy. When you build from source,
put your own free WalletConnect project ID into `.env` as `SILAS_WC_PROJECT`.

**Extensions.** Manifest v3 Chrome extensions load from an unpacked folder, and **each profile has its own
extension storage**. Electron implements only part of the Chrome extension API, so some extensions won't run.

**Claude and GPT panel (Pro).** Opens next to the page; you sign in on the sites themselves, with your own
account, inside your profile's partition. **No API keys and none of our servers in between.**

**P2P chat (Pro).** Messages over Nostr through free public relays, without a server of ours. The text is
encrypted; what the relays can still see is described in the limits below.

**Page translation.** Translates the visible text of a page through **your own LibreTranslate server**: you
enter its address, and the text goes only there — never to Google or to us. Until a server is set, the button
sends nothing. The request goes through the profile's session, so the profile's proxy applies.

**Passwords.** We ask on every login, store them encrypted with Windows facilities, separate for every profile.

**Appearance.** Themes are data, not code: colors, radii, fonts, an image or video background, free arrangement
of header and start-page elements. Themes move as a single file. Ready-made ones are in the
[themes](themes/README.md) folder: download, import, tweak.

**History and bookmarks.** Separate for each profile and **encrypted**, like passwords: a list of visited pages
is exactly what gets bought from a privacy browser. Can be switched off entirely or per profile.

**What you give away.** A self-check page right in the browser: IP and country through the proxy, consistency of
language, timezone and platform, WebRTC leaks, canvas and audio hashes — plus a "what we don't hide" section.

**Moving from another anti-detect browser.** Import profiles from Dolphin, GoLogin, AdsPower, Incogniton: name,
group, notes, proxy with password, languages, timezone, screen, cookies. We first show what we understood and
what we did not — and only then create anything.

**Portable mode.** A marker file next to the program, and all data lives there too, on a flash drive.

**Disposable profile and panic.** A disposable profile vanishes entirely on exit; panic closes the browser
instantly and does not restore tabs on the next launch.

---

## What Silas can't do — and doesn't pretend to

This is the honest list. A privacy browser gets caught lying once, and that is forever.

- **We don't change the TLS or HTTP/2 fingerprint.** That is the engine level: touching it means rebuilding
  Chromium. Serious anti-fraud systems can see it. Our spoofing works at the JS and header level — enough
  against most checks, but not against all of them.
- **Profile partitions are not encrypted.** Cookies and storage are written by Chromium, and we don't reach into
  that path. Only secrets (passwords, proxy passwords) are encrypted, using Windows facilities. That protects
  against "the file was stolen", not against someone sitting at this machine under your user account.
- **There is no sync between machines, and there won't be.** We have no servers, and that is the whole point.
- **"Unlimited profiles" is about storage.** On 8 GB, roughly 5–15 can be live at once; the rest sleep and use
  no memory. We will not claim you can open a hundred at the same time.
- **Wallet extensions don't work** (MetaMask, Phantom and the like) — an Electron limit, explained above. The
  WalletConnect wallet replaces them, and the signing happens on your phone.
- **Windows only.** Mac and Linux builds are planned, not built. An "AI browser" mode is also only planned.
- **The installer is not code-signed yet.** Windows SmartScreen will show a warning: a certificate costs money
  we don't have before the first revenue. Click "More info" → "Run anyway", or build from source.
- **It doesn't update itself.** The browser only checks whether a new version is out and gives you a link.
  Downloading and installing is manual: without code signing, auto-update would mean "download and run our exe
  without looking".
- **The VPN is the one you bring.** We run no VPN servers: the config is your provider's, stored encrypted,
  and the traffic goes through that provider. The tunnel comes from a third-party open-source helper
  (wireproxy), because we won't write our own WireGuard — cryptography is not the place for homemade code.
- **The chat is half-visible to the relay.** The text is encrypted, but public Nostr relays see who talks to
  whom and when. That is how Nostr works, not a shortcoming of ours.
- **The local API is not CDP.** Puppeteer and Playwright don't connect to it: Chromium's debugging port gives
  full access to all pages without a token, and we won't enable it by default.

---

## Installation

Requirements: **Windows 10 or 11, 64-bit (x64)**.

1. Download `Silas-x.y.z-setup.exe` from [releases](../../releases).
2. Run it. It installs **into your user folder, without administrator rights**. Windows SmartScreen will warn
   you ("Windows protected your PC"): the installer is not code-signed yet, because a certificate costs money.
   Click **More info → Run anyway**, or build from source (below) if you'd rather not.
3. On first launch the browser shows a **16-digit number**. It is the key to the app: it is asked for at login
   and your Pro subscription is tied to it. Save it. The number cannot be recovered — we have neither your
   email nor you.

Data (profiles, cookies, passwords, themes) lives in `%APPDATA%\silas`. Uninstalling **does not touch** it:
silently wiping someone's accounts would be a dirty trick. To delete everything, remove that folder by hand.

---

## Pro

The core is free forever, **unlimited profiles** included. Pro is conveniences on top:

- import cookies (JSON / Netscape) into a profile;
- the Claude and GPT panel;
- bulk operations in "All profiles": sleep, group, proxy, delete, IP check;
- fingerprint templates by country: language, time zone and screen in one choice;
- scripts: your own JS in an open page, on a button;
- a local API on 127.0.0.1 with a token;
- P2P chat on Nostr;
- VPN per profile from your own WireGuard config, and a manager for those configs.

The Pro screen inside the browser marks what is and isn't ready for every item — there are no "coming soon"
promises.

| Term | Price | Per month |
|---|---|---|
| 1 month | $5 | $5.00 |
| 3 months | $13 | $4.33 |
| 6 months | $24 | $4.00 |
| 1 year | $45 | $3.70 |

Payment is crypto sent straight to a wallet, no middleman and no registration: USDT, USDC, SOL and BTC on TRON,
Ethereum, Arbitrum, Base and Solana. The browser talks only to the Silas purchase server — to create an order,
check its status and fetch the key.

**The key is verified offline.** It holds an expiry date and a signature; the public key is inside the build
itself. There is no validation server: the browser checks the signature and the date on its own. When the date
passes, Pro switches off; pay again and you get a new key. Even if the purchase server is switched off
completely, whoever has already paid keeps Pro until the date.

---

## Build it yourself

```bash
npm install
npm run vendor         # download the VPN helper (wireproxy, sha256-verified)
npm run build          # build
npm start              # build and run
npm run installer      # build the installer (release/)
```

Needs Node 24+ (npm comes with it); Windows for now. The code is TypeScript and Svelte, the engine is Electron (Chromium comes ready-made, we write
our own layer on top). Comments in the code explain **why** something is done, not what a line does — they are
worth reading, not just the code.

The installer contains exactly the app: the file list is set in `electron-builder.yml`, and everything else
(sources, notes in `design/`, secrets, the server side) stays out of the build.

---

## License

[MIT](LICENSE) — take it, use it, change it, sell it; keep the authorship line and expect no warranty.

**Everything is open.** There are no closed modules and none planned: Pro is an honest flag you can see right in
the source, and we don't hide it. Yes, it can be cut out. Whoever doesn't want to pay won't; the rest pay for a
ready-made build, updates and not having to tinker. That is why the price is what it is. Hiding the check more
cleverly would be effort spent on the wrong thing, and a closed module inside a privacy browser would raise
exactly the questions we are trying to get away from.

---

## Support the project

Silas is free and has no investors. If it is useful to you, you can chip in with crypto. This is a donation
and has nothing to do with Pro.

**Bitcoin (BTC)** — send only BTC, on the **Bitcoin** network:

```
bc1qm30elqpx6u8a4esg7539q66fvxswhkk9savvdt
```

**Solana** — send only **SOL** or **USDC**, on the **Solana** network:

```
AhY9Gf5QkFGQkJrHg1zfcdNDebBQtoa6v2ywkUHzvECW
```

In plain words: pick the network first, then paste the address. Do not send ETH, USDT on Ethereum or TRON, or
anything on another network to these addresses — a coin sent to the wrong network is lost for good, and nobody
can get it back. If your exchange asks for a network, choose "Bitcoin" for the first address and "Solana" for
the second. When in doubt, send a small test amount first.

---

<a id="ru"></a>

<div align="center">

<img src="build/icon.png" width="112" alt="Silas">

# Silas

[English](#en) | **Русский**

**Браузер, в котором профилей столько, сколько тебе нужно. Бесплатно.**

Антидетект с безлимитом профилей бесплатно · без облака · без телеметрии · с открытым кодом

</div>

---

## Что это и для кого

Silas — приватный антидетект-браузер для тех, кто разводит несколько аккаунтов: разные магазины, клиенты,
рекламные кабинеты, рабочее и личное. У каждого профиля свои куки, свой отпечаток и свой прокси или ВПН, поэтому
аккаунты не склеиваются ни общим адресом, ни общим набором примет.

Это приложение на Electron: Chromium идёт готовым, мы пишем только свой слой сверху (профили, отпечаток,
блокировка, интерфейс). Ядро бесплатно и **не ограничивает число профилей** — это и есть главное отличие от
платных антидетект-браузеров. Pro — необязательные удобства сверху (см. ниже).

---

## Зачем он

Если ты ведёшь больше одного аккаунта, ты знаешь цену вопроса: популярные антидетект-браузеры ограничивают
бесплатный тариф горсткой профилей (см. таблицу), а дальше просят платный план. Насколько нам известно, у них
каждый профиль — отдельный экземпляр браузера, поэтому десяток таких не держит слабый компьютер.

Silas устроен иначе. Профиль — это изолированный контекст **внутри одного браузера**: свои куки, своё хранилище,
свой кэш, свой отпечаток, свой прокси. Поэтому их можно держать **сколько угодно**.

| Профилей бесплатно | Silas | [Dolphin Anty](https://dolphin-anty.com) | [GoLogin](https://gologin.com) | [AdsPower](https://www.adspower.com) | [Incogniton](https://incogniton.com) |
|---|---|---|---|---|---|
| Лимит | **без ограничений** | 5 | 3 | 2–5 | 10 |

Цифры у остальных — лимиты бесплатных тарифов с их публичных страниц с ценами, как мы их прочитали
13 ноября 2026 года. Тарифы меняются, поэтому перед выбором сверься со страницей самого сервиса.

Платное у нас есть — раздел Pro ниже, — но **число профилей там не ограничено никогда**. Платишь за удобства,
а не за право пользоваться своим же браузером.

---

## Что уже работает

**Профили.** Безлимит, свой отпечаток у каждого, свой прокси, своя метка и аватарка, группы, поиск, менеджер
«Все профили», клонирование, резервные копии по расписанию, правило «какой сайт в каком профиле». Профиль —
это партиция внутри одного приложения, поэтому **хранить** их можно сколько угодно; на машине с 8 ГБ
одновременно **живыми** бывает примерно 5–15, а неиспользуемые вкладки засыпают.

**Отпечаток.** User-Agent, Client Hints, `navigator.userAgentData`, платформа, экран, ядра, память, видеокарта,
canvas, WebGL, часовой пояс, язык и геолокация — одним согласованным набором. Два режима: «Приватность» (один
отпечаток как у всех, растворяешься в толпе) и «Антидетект» (свой реалистичный отпечаток на каждый профиль).
Любое поле можно задать руками, а на экране сразу видно, **сходится ли всё в одну машину** — расхождение
опаснее, чем отсутствие подмены.

**Сеть.** Прокси на профиль (HTTP и SOCKS5, в том числе с логином и паролем), библиотека прокси с импортом
списком и массовой проверкой, часовой пояс и язык автоматически под страну прокси, WebRTC не выдаёт локальные
адреса. **Прокси умер — страница не откроется напрямую**: настоящий адрес не светится никогда.

**ВПН на профиль (Pro).** Вставляешь конфиг WireGuard любого провайдера, и туннель поднимается **внутри
браузера**, в пользовательском пространстве, через маленького помощника ([wireproxy](https://github.com/windtf/wireproxy), MIT):
у каждого профиля свой туннель и свой выход. Права администратора не нужны, системную сеть это не трогает. Для
профиля он работает как прокси и под той же защитой — туннель упал, страница напрямую не откроется. Трафик идёт
через твоего VPN-провайдера, а не через нас.

**Память.** Вкладки, которыми не пользуются, засыпают: страница закрывается целиком вместе со своим процессом,
а вкладка остаётся на месте — нажал, и она вернулась туда же, где была. Профили засыпают так же.
Замерено на десяти живых профилях: **1,4–1,8 ГБ → 421 МБ** после засыпания вкладок, все профили на месте.

**Блокировка.** Реклама и трекеры режутся и по сети, и косметически, в обоих режимах отпечатка, по умолчанию
включено. Списки: EasyList, EasyPrivacy и списки uBlock Origin, плюс RU AdList для русскоязычных сайтов.
Сломанный сайт лечится исключением по домену (плашка в шапке предложит), а не выключением защиты целиком.

**Кошелёк без расширений.** Расширения-кошельки вроде MetaMask и Phantom **в Electron не работают**, и наш код
этого не чинит: служебный воркер Phantom написан ES-модулем, а Chromium внутри Electron такие не регистрирует
вовсе; воркер MetaMask стартует, но падает на отсутствующем `chrome.windows`. Поэтому кошелёк в Silas сделан
через WalletConnect: сайт видит обычный `window.ethereum`, а подписываешь ты **на телефоне**, в своём
кошельке. Приватный ключ в браузере не живёт вообще. По умолчанию выключено и включается на профиль, потому что
сам `window.ethereum` — заметный признак того, что у человека есть кошелёк. Запросы на чтение (баланс, вызовы
контрактов) уходят на публичный узел через прокси профиля. Если собираешь из исходников, впиши свой бесплатный
WalletConnect project ID в `.env` как `SILAS_WC_PROJECT`.

**Расширения.** Расширения Chrome по манифесту v3 грузятся распакованной папкой, и **у каждого профиля своё
хранилище расширения**. Electron реализует лишь часть API расширений Chrome, поэтому некоторые не запустятся.

**Панель Клода и ГПТ (Pro).** Открывается рядом со страницей, вход — на самих сайтах, своим аккаунтом, в
партиции своего профиля. **Никаких API-ключей и никаких наших серверов посередине.**

**P2P-чат (Pro).** Сообщения по Nostr через бесплатные публичные релеи, без нашего сервера. Текст зашифрован;
что релеи всё же видят — в списке ограничений ниже.

**Перевод страницы.** Переводит видимый текст страницы через **твой собственный сервер LibreTranslate**: ты
вписываешь его адрес, и текст уходит только туда — не в Google и не к нам. Пока сервер не вписан, кнопка
ничего не отправляет. Запрос идёт сессией профиля, поэтому действует прокси профиля.

**Пароли.** Спрашиваем на каждом входе, храним зашифрованными средствами Windows, свои у каждого профиля.

**Внешний вид.** Темы — это данные, а не код: цвета, радиусы, шрифты, фон картинкой или видео, свободная
расстановка элементов шапки и стартовой. Темы переносятся одним файлом. Готовые — в папке
[themes](themes/README.md): скачал, импортировал, правишь под себя.

**История и закладки.** Свои у каждого профиля и **зашифрованы**, как пароли: список посещённых страниц — это и
есть то, что покупают у браузера приватности. Выключаются целиком или в отдельном профиле.

**Что ты отдаёшь наружу.** Страница самопроверки прямо в браузере: IP и страна через прокси, согласованность
языка, пояса и платформы, утечки WebRTC, хеши canvas и звука — и раздел «чего мы не прячем».

**Переезд с другого антидетекта.** Импорт профилей из Dolphin, GoLogin, AdsPower, Incogniton: имя, группа,
заметки, прокси с паролем, языки, пояс, экран, куки. Сначала показываем, что поняли, а что нет, — и только
потом создаём.

**Портативный режим.** Файл-метка рядом с программой — и все данные живут там же, на флешке.

**Разовый профиль и паника.** Разовый исчезает целиком при выходе; паника закрывает браузер мгновенно и не
возвращает вкладки при следующем запуске.

---

## Чего Silas не умеет — и не притворяется

Это честный список. Браузер приватности ловят на вранье один раз и навсегда.

- **TLS- и HTTP/2-отпечаток не меняем.** Это уровень движка: чтобы его трогать, нужно пересобирать Chromium.
  Серьёзные антифрод-системы это видят. Подмена у нас на уровне JS и заголовков — этого хватает против
  большинства проверок, но не против всех.
- **Партиции профилей не шифруются.** Куки и хранилище пишет Chromium, мы в этот путь не влезаем. Шифруются
  только секреты (пароли, пароли прокси) — средствами Windows. Защита от «украли файл», а не от того, кто сидит
  за этой машиной под твоей учётной записью.
- **Синхронизации между машинами нет и не будет.** У нас нет серверов, и в этом весь смысл.
- **«Безлимит профилей» — это про хранение.** Одновременно живых на 8 ГБ — примерно 5–15; остальные спят и
  память не занимают. Врать, что можно открыть сто разом, мы не будем.
- **Расширения-кошельки не работают** (MetaMask, Phantom и подобные) — ограничение Electron, причина выше.
  Заменяет их кошелёк через WalletConnect, подпись — на телефоне.
- **Только Windows.** Сборки под Mac и Linux — в планах, их ещё нет. Режим «ИИ-браузер» тоже только в планах.
- **Установщик пока без подписи кода.** Windows SmartScreen покажет предупреждение: сертификат стоит денег,
  которых до первой выручки нет. Нажми «Подробнее» → «Выполнить в любом случае» или собери из исходников.
- **Обновляется не сам.** Браузер только проверяет, вышла ли новая версия, и даёт ссылку. Качать и ставить —
  руками: пока нет подписи кода, автообновление означало бы «скачай и запусти наш exe не глядя».
- **ВПН — тот, который приносишь ты.** Своих VPN-серверов у нас нет: конфиг твоего провайдера лежит
  зашифрованным, трафик идёт через этого провайдера. Туннель поднимает чужой открытый помощник (wireproxy): свой
  WireGuard мы писать не станем — криптография не то место, где уместен самодельный код.
- **Чат видно релею наполовину.** Текст зашифрован, но публичные релеи Nostr видят, кто с кем переписывается и
  когда. Это устройство Nostr, а не наша недоработка.
- **Локальный API — не CDP.** Puppeteer и Playwright к нему не подключаются: отладочный порт Chromium даёт
  полный доступ ко всем страницам без токена, и включать его по умолчанию мы не станем.

---

## Установка

Требования: **Windows 10 или 11, 64-разрядная (x64)**.

1. Скачай `Silas-x.y.z-setup.exe` из [релизов](../../releases).
2. Запусти. Ставится **в твою папку пользователя, без прав администратора**. Windows SmartScreen предупредит
   («Windows защитила ваш компьютер»): у установщика пока нет подписи кода, сертификат стоит денег. Нажми
   **«Подробнее» → «Выполнить в любом случае»** или собери из исходников (ниже), если так спокойнее.
3. При первом запуске браузер выдаст **16-значный номер**. Это ключ от приложения: его спрашивают при входе и
   к нему привязана подписка Pro. Сохрани его. Восстановить номер нельзя — у нас нет ни твоей почты, ни тебя.

Данные (профили, куки, пароли, темы) лежат в `%APPDATA%\silas`. Удаление программы их **не трогает**: стереть
аккаунты молча было бы свинством. Хочешь удалить всё — удали эту папку руками.

---

## Pro

Ядро бесплатно навсегда, включая **безлимит профилей**. Pro — это удобства сверху:

- импорт куки (JSON / Netscape) в профиль;
- панель Клода и ГПТ;
- массовые операции в «Все профили»: сон, группа, прокси, удаление, проверка IP;
- шаблоны отпечатка по стране: язык, пояс и экран одним выбором;
- сценарии: свой JS в открытой странице по кнопке;
- локальный API на 127.0.0.1 с токеном;
- P2P-чат на Nostr;
- ВПН на профиль из своего конфига WireGuard и менеджер этих конфигов.

Экран Pro в самом браузере честно помечает, что по каждому пункту готово, а что нет, — обещаний «скоро» нет.

| Срок | Цена | В месяц |
|---|---|---|
| Месяц | $5 | $5,00 |
| 3 месяца | $13 | $4,33 |
| 6 месяцев | $24 | $4,00 |
| Год | $45 | $3,70 |

Оплата криптой напрямую на кошелёк, без посредника и без регистрации: USDT, USDC, SOL и BTC в сетях TRON,
Ethereum, Arbitrum, Base и Solana. Браузер обращается только к серверу покупки Silas — создать заявку, узнать
состояние, забрать ключ.

**Ключ проверяется офлайн.** В нём дата окончания и подпись; публичный ключ лежит в самой сборке. Сервера
валидации нет: браузер сам проверяет подпись и дату. Дата прошла — Pro гаснет, заплатил снова — получил новый
ключ. Даже если сервер покупки выключить совсем, у того, кто уже заплатил, Pro работает до этой даты.

---

## Собрать самому

```bash
npm install
npm run vendor         # скачать помощника ВПН (wireproxy, со сверкой sha256)
npm run build          # сборка
npm start              # собрать и запустить
npm run installer      # собрать установщик (release/)
```

Нужен Node 24+ (npm идёт в комплекте); пока только Windows. Код — TypeScript и Svelte, движок — Electron (Chromium идёт готовым, мы пишем свой слой сверху).
Комментарии в коде объясняют **почему** так сделано, а не что делает строка, — читать стоит их, а не только код.

В установщик попадает ровно приложение: список файлов задан в `electron-builder.yml`, всё остальное
(исходники, записи в `design/`, секреты, серверная часть) в сборку не едет.

---

## Лицензия

[MIT](LICENSE) — бери, пользуйся, меняй, продавай; сохрани строку об авторстве и не жди гарантий.

**Открыто всё.** Закрытых модулей нет и не планируется: Pro — это честный флаг, который видно прямо в исходниках,
и мы его не прячем. Да, его можно выпилить. Кто хочет не платить — не заплатит; остальные платят за готовую
сборку, обновления и за то, что не надо возиться. Поэтому и цена такая. Прятать проверку хитрее — тратить силы
не на то, а закрытый модуль внутри браузера приватности вызывал бы ровно те вопросы, от которых мы уходим.

---

## Поддержать проект

Silas бесплатный и без инвесторов. Если он тебе полезен, можно скинуться криптой. Это добровольный донат, к Pro он
не относится.

**Bitcoin (BTC)** — шли только BTC, в сети **Bitcoin**:

```
bc1qm30elqpx6u8a4esg7539q66fvxswhkk9savvdt
```

**Solana** — шли только **SOL** или **USDC**, в сети **Solana**:

```
AhY9Gf5QkFGQkJrHg1zfcdNDebBQtoa6v2ywkUHzvECW
```

Простыми словами: сначала выбери сеть, потом вставляй адрес. Не отправляй на эти адреса ETH, USDT из сети Ethereum
или TRON и вообще ничего из других сетей — монета, ушедшая не в ту сеть, пропадает насовсем, вернуть её никто не
сможет. Если биржа спрашивает сеть, для первого адреса выбери «Bitcoin», для второго — «Solana». Сомневаешься —
сначала отправь маленькую пробную сумму.
