<a id="en"></a>

<div align="center">

<img src="build/icon.png" width="112" alt="Silas">

# Silas

**English** | [Русский](#ru)

**A browser with as many profiles as you need. Free.**

Anti-detect with unlimited free profiles · no cloud · no telemetry · open source

</div>

---

## What it is

Silas is a private anti-detect browser for people who run several accounts: different shops, clients, ad accounts,
work and personal. Every profile has its own cookies, its own fingerprint and its own proxy or VPN, so accounts are not
linked by a shared address or a shared set of traits.

It is an Electron app (Electron 45, Chromium 156 at the time of writing): Chromium comes ready-made, and we write only
our own layer on top: profiles, fingerprint, blocking and the interface. The core is free and has **no limit on the number of
profiles**. Pro is optional conveniences on top (see below). There is no cloud, no telemetry and no account on our servers.

Silas runs on **Windows, macOS and Linux**.

---

## Looks

<table>
<tr>
<td width="33%"><img src="docs/themes/steel.jpg" alt="Steel"><br><sub><b>Steel</b></sub></td>
<td width="33%"><img src="docs/themes/galaxy.jpg" alt="Galaxy"><br><sub><b>Galaxy</b></sub></td>
<td width="33%"><img src="docs/themes/terminal.jpg" alt="Terminal"><br><sub><b>Terminal</b></sub></td>
</tr>
<tr>
<td width="33%"><img src="docs/themes/brig.jpg" alt="The Brig"><br><sub><b>The Brig</b></sub></td>
<td width="33%"><img src="docs/themes/last-supper.jpg" alt="The Last Supper"><br><sub><b>The Last Supper</b></sub></td>
<td width="33%"><img src="docs/themes/school-of-athens.jpg" alt="The School of Athens"><br><sub><b>The School of Athens</b></sub></td>
</tr>
</table>

The look is yours and stays on your machine: sites see the default, you see your theme. Themes are plain data (colours, a background motif or a picture): no code, no network. The painted ones are alive: the brig rolls on the swell, the waves run; a neon city rains, chrome flows, the aurora breathes, all drawn by code; on the paintings the cursor carries a torch or leaves stardust. The paintings are public-domain art by Aivazovsky, Leonardo da Vinci and Raphael.

---

## Why it exists

Anyone who runs more than a few accounts knows the problem: most anti-detect browsers limit the free tier to a handful of profiles
and ask for a paid plan beyond that. Silas takes a different route. A profile is an isolated context **inside one browser**:
its own cookies, its own storage, its own cache, its own fingerprint and its own proxy. That is why you can keep **as many
profiles as you like**.

There is a paid tier (see Pro below), but **the number of profiles is never limited there either**. You pay for
conveniences, not for the right to use your own browser.

---

## How it works, in short

- **Isolation.** Every profile is its own Electron session partition (`persist:profile-N`): separate cookies, localStorage, IndexedDB, cache and service workers. Nothing is shared between profiles, and each has its own proxy or VPN applied at the network layer.
- **Fingerprint.** Canvas, WebGL, audio, fonts, screen, hardware and language are spoofed from one coherent device template per profile (at the JavaScript level, injected before the page's own scripts, also into iframes and dedicated workers), so the values agree with each other and with the proxy's country and timezone.
- **Network.** A profile with a proxy or VPN never falls back to your real address: if the tunnel is down, pages do not load. WebRTC is restricted so that STUN cannot reveal your IP.
- **Engine.** Silas does not change the TLS fingerprint (see the limits below).

## Checked in the real app

Same build, a profile behind a WireGuard VPN (Poland): [BrowserLeaks](https://browserleaks.com/webrtc) reports *No Leak* (no local or public WebRTC address), [CreepJS](https://abrahamjuliot.github.io/creepjs/) shows the VPN country's timezone and blocked WebRTC. Two profiles on the same machine get different fingerprints.

<table><tr>
<td width="50%"><img src="docs/checks/webrtc.jpg" alt="BrowserLeaks WebRTC: no leak"></td>
<td width="50%"><img src="docs/checks/creepjs.jpg" alt="CreepJS"></td>
</tr></table>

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

**MacBook preset (free).** In "Anti-detect" a profile can present itself as a MacBook on Apple Silicon: platform, User-Agent,
Client Hints, screen and GPU change together. The honest limit: fonts and exact text rendering still come from your
machine, so it is a Mac on the surface, not a copy of a real one.

**AI agent (free, your own API key).** A side-panel agent works the open tab for you: it reads the page, clicks, types and
scrolls, and finishes the task you gave it. The key stays encrypted on your machine and the requests go through the
profile's proxy. Page text is treated as untrusted data, risky clicks (buy, send, delete, sign in) wait for your
confirmation, and it never types into password or card fields.

**Search suggestions (off by default).** Suggestions in the address bar and on the start page, asked through the profile proxy,
without cookies or referrer.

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

**Passwords.** We ask on every login and store them encrypted with the secure storage of your system (Windows DPAPI, the macOS Keychain, libsecret on Linux), separate for every profile.

**Appearance.** Themes are data, not code: colors, radii, fonts, an image or video background, free arrangement
of header and start-page elements. Themes move as a single file. Ready-made ones are in the
[themes](themes/README.md) folder: download, import, tweak.

**History and bookmarks.** Separate for each profile and **encrypted**, like passwords: a list of visited pages
is exactly what gets bought from a privacy browser. Can be switched off entirely or per profile.

**What you give away.** A self-check page right in the browser: IP and country through the proxy, consistency of
language, timezone and platform, WebRTC leaks, canvas and audio hashes — plus a "what we don't hide" section.

**Moving from another anti-detect browser.** Import profiles exported from other anti-detect browsers: name, group, notes, proxy with password, languages, timezone, screen, cookies. We first show what we understood and what we did not, and only then create anything.

**Portable mode.** A marker file next to the program, and all data lives there too, on a flash drive.

**Disposable profile and panic.** A disposable profile vanishes entirely on exit; panic closes the browser
instantly and does not restore tabs on the next launch.

---

## What Silas can't do, and doesn't pretend to

This is the honest list. A privacy browser gets caught lying once, and that is forever.

- **We don't change the TLS or HTTP/2 fingerprint.** That is the engine level: touching it means rebuilding Chromium. Serious anti-fraud systems can see it. Our spoofing works at the JavaScript and header level: enough against most checks, but not against all of them.
- **Service workers and shared workers are not spoofed.** Dedicated workers and iframes are; the other two worker kinds still show the real core count and language to a test that looks for exactly that. Fingerprint tests such as CreepJS report this as a mismatch.
- **Noise has a price.** Audio and canvas noise keep your fingerprint unique per profile, and a determined test can notice that noise exists.
- **WebRTC calls do not work in a profile that hides WebRTC or uses a proxy.** That is the price of not leaking your address: Meet, Discord in the browser and similar call sites need a profile with WebRTC left on and no proxy.
- **Profile partitions are not encrypted.** Cookies and storage are written by Chromium, and we do not reach into that path. Only secrets (passwords, proxy passwords, the Pro key) are encrypted, with your system's secure storage. That protects against "the file was stolen", not against someone sitting at this machine under your user account.
- **There is no sync between machines, and there won't be.** We have no servers, and that is the whole point.
- **"Unlimited profiles" is about storage.** On 8 GB, roughly 5 to 15 can be live at once; the rest sleep and use no memory. We will not claim you can open a hundred at the same time.
- **Wallet extensions don't work** (MetaMask, Phantom and the like): an Electron limit, explained above. The WalletConnect wallet replaces them, and the signing happens on your phone.
- **Mac and Linux are new and less tested than Windows.** The builds come from CI and are unsigned: macOS will ask you to allow the app in System Settings.
- **Installers are not code-signed yet.** Windows SmartScreen shows a warning: a certificate costs money we do not have before the first revenue. Click "More info", then "Run anyway", or build from source.
- **It doesn't update itself.** The browser only checks whether a new version is out and gives you a link. Downloading and installing is manual: without code signing, auto-update would mean "download and run our file without looking".
- **The VPN is the one you bring.** We run no VPN servers: the config is your provider's, stored encrypted, and the traffic goes through that provider. The tunnel comes from a third-party open-source helper (wireproxy), because we won't write our own WireGuard: cryptography is not the place for homemade code.
- **The chat is half-visible to the relay.** The text is encrypted, but public Nostr relays see who talks to whom and when. That is how Nostr works, not a shortcoming of ours.
- **The local API is not CDP.** Puppeteer and Playwright do not connect to it: Chromium's debugging port gives full access to all pages without a token, and we do not enable it by default.
- **Warm-up only browses.** It opens sites, scrolls, watches and pauses. It does not like, comment, follow, post or sign in, and it is not going to: automatic engagement from many accounts is platform manipulation.

---

## Installation

Download the file for your system from [Releases](../../releases):

| System | File |
|---|---|
| Windows 10/11 (x64) | `Silas-x.y.z-setup.exe` |
| macOS, Apple Silicon | `Silas-x.y.z-mac-arm64.dmg` |
| macOS, Intel | `Silas-x.y.z-mac-x64.dmg` |
| Linux (x64) | `Silas-x.y.z-linux-x86_64.AppImage` or `Silas-x.y.z-linux-amd64.deb` |

**Windows.** Run the installer. It installs **into your user folder, without administrator rights**. SmartScreen will warn you
("Windows protected your PC") because the installer is not code-signed yet: click **More info, then Run anyway**, or build
from source (below).

**macOS.** Open the `.dmg` and drag Silas to Applications. The app is not notarized by Apple yet (that costs $99 a year), so macOS blocks it on the first launch.
Do one of these, once:

1. Try to open Silas. If macOS says it could not verify it ("Silas was not opened"), press **Done**, not the blue "Move to Trash" button, then open **System Settings, Privacy & Security**, scroll to the very bottom and press **Open Anyway** next to "Silas was blocked", then confirm with your password or Touch ID. On macOS 15 and newer the old "right-click, Open" trick no longer works; this button is the way.
2. If macOS says **"Silas is damaged and can't be opened"** (the file is fine, this is how Apple Silicon reports an unsigned download), run this in Terminal and open the app again:

   ```
   xattr -cr /Applications/Silas.app
   ```

   If it still says damaged, add a local signature (free, takes a second):

   ```
   codesign --force --deep --sign - /Applications/Silas.app
   ```

macOS may ask for your login password once, for "Silas Safe Storage": that is the Keychain item where Silas keeps the key that encrypts your passwords and Pro key. Enter the password and choose **Always Allow**; Silas never sends it anywhere.

To uninstall, drag Silas from Applications to the Trash. Your data stays in `~/Library/Application Support/silas` until you delete that folder.

**Linux.** AppImage: `chmod +x Silas-*.AppImage`, then run it. Debian and Ubuntu: `sudo apt install ./Silas-*-linux-amd64.deb`.
To store secrets Silas needs a system keyring (libsecret, for example GNOME Keyring or KWallet); without one the browser says
that encryption is unavailable instead of writing secrets in plain text.

On first launch the browser shows a **16-digit number**. It is the key to the app: it is asked for at login and your Pro
subscription is tied to it, not to a device. Save it. The number cannot be recovered: we have neither your email nor you.

Your data (profiles, cookies, passwords, themes) lives in:

- Windows: `%APPDATA%\silas`
- macOS: `~/Library/Application Support/silas`
- Linux: `~/.config/silas`

Uninstalling **does not touch** it: silently wiping someone's accounts would be a dirty trick. To delete everything, remove that folder by hand.

---

## Pro

The core is free forever, **unlimited profiles** included. Pro is conveniences on top:

- import cookies (JSON / Netscape) into a profile;
- profile warm-up: a plan of several days, sessions a day, minutes per session and active hours; the profile browses ordinary and feed sites like a person (scrolls, watches, pauses) and builds history and cookies. It never likes, comments or signs in;
- the Claude and GPT panel;
- bulk operations in "All profiles": sleep, group, proxy, delete, IP check;
- fingerprint templates by country: language, time zone and screen in one choice;
- the window synchronizer: a click and a scroll in the leading window are repeated in the other selected profiles;
- scripts: your own JS in an open page, on a button;
- a local API on 127.0.0.1 with a token;
- P2P chat on Nostr;
- VPN per profile from your own WireGuard config, a manager for those configs, and rotation to the next config when a tunnel is dead.

When a Pro term ends, the paid functions switch off (the VPN tunnel does not come up, the paid sections disappear) and nothing is deleted:
profiles, configs and settings are all still there and come back with a new key. The browser itself and profiles without a VPN keep working.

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
npm run vendor         # download the VPN helper for your system (wireproxy, sha256-verified)
npm run build          # build
npm start              # build and run
npm run dist:win        # Windows app folder (release/win-unpacked)
npm run dist:mac       # macOS dmg (run on a Mac)
npm run dist:linux     # AppImage and deb (run on Linux)
```

Needs Node 24+ (npm comes with it). The code is TypeScript and Svelte, the engine is Electron. Pro values (public verification keys, the purchase server address, the
WalletConnect project ID) are taken from `.env` at build time: copy `.env.example` to `.env` and fill in what you need; without them the build works, Pro stays "Free".
Comments in the code explain **why** something is done, not what a line does, so they are worth reading, not just the code.

The installer contains exactly the app: the file list is set in `electron-builder.yml`, and everything else (sources, notes, secrets, the server side) stays out of the build.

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

**Bitcoin (BTC)**: send only BTC, on the **Bitcoin** network:

```
bc1qgmrpdl3f3wv5aj664ujja4uh7rf7ef0rc4gkxz
```

**BNB Smart Chain (BSC)**: send **BNB** or **USDT (BEP-20)**, on the **BNB Smart Chain** network:

```
0xd111C159bF6c0cAD6C5E26205Ff2c71731ff3d2e
```

In plain words: pick the network first, then paste the address. If your exchange asks for a network, choose **Bitcoin** for the first address
and **BNB Smart Chain (BEP20)** for the second. Do not use any other network, including the old BNB Beacon Chain (BEP2), Ethereum or TRON:
a coin sent to the wrong network is lost for good, and nobody can get it back. When in doubt, send a small test amount first.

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

## Что это

Silas: приватный антидетект-браузер для тех, кто ведёт несколько аккаунтов: разные магазины, клиенты, рекламные кабинеты,
рабочее и личное. У каждого профиля свои куки, свой отпечаток и свой прокси или VPN, поэтому аккаунты не склеиваются ни общим
адресом, ни общим набором примет.

Это приложение на Electron (Electron 45, Chromium 156 на момент написания): Chromium идёт готовым, мы пишем только свой слой сверху:
профили, отпечаток, блокировку и интерфейс. Ядро бесплатно и **не ограничивает число профилей**. Pro: необязательные удобства сверху (см. ниже).
Облака, телеметрии и аккаунта на наших серверах нет.

Silas работает на **Windows, macOS и Linux**.

---

## Как это выглядит

<table>
<tr>
<td width="33%"><img src="docs/themes/steel.jpg" alt="Сталь"><br><sub><b>Сталь</b></sub></td>
<td width="33%"><img src="docs/themes/galaxy.jpg" alt="Галактика"><br><sub><b>Галактика</b></sub></td>
<td width="33%"><img src="docs/themes/terminal.jpg" alt="Терминал"><br><sub><b>Терминал</b></sub></td>
</tr>
<tr>
<td width="33%"><img src="docs/themes/brig.jpg" alt="Бриг"><br><sub><b>Бриг</b></sub></td>
<td width="33%"><img src="docs/themes/last-supper.jpg" alt="Тайная вечеря"><br><sub><b>Тайная вечеря</b></sub></td>
<td width="33%"><img src="docs/themes/school-of-athens.jpg" alt="Афинская школа"><br><sub><b>Афинская школа</b></sub></td>
</tr>
</table>

Оформление твоё и остаётся на твоей машине: сайты видят стандартное, ты свою тему. Тема это просто данные (цвета, мотив фона или картинка): без кода и без сети. Живые темы двигаются: бриг качается на волне, бегут волны; неоновый город дождит, течёт хром, дышит северное сияние, всё нарисовано кодом; на картинах курсор несёт факел или оставляет звёздную пыль. Картины: общественное достояние (Айвазовский, Леонардо да Винчи, Рафаэль).

---

## Зачем он

Кто ведёт больше нескольких аккаунтов, знает проблему: в большинстве антидетект-браузеров бесплатный тариф ограничен горсткой профилей, а дальше
нужен платный план. Silas идёт другим путём. Профиль это изолированный контекст **внутри одного браузера**: свои куки, своё хранилище, свой кэш,
свой отпечаток и свой прокси. Поэтому профилей можно держать **сколько угодно**.

Платное у нас есть (раздел Pro ниже), но **число профилей там не ограничено никогда**. Платишь за удобства, а не за право пользоваться своим же браузером.

---

## Как это устроено, коротко

- **Изоляция.** Каждый профиль это отдельная сессия Electron (`persist:profile-N`): свои cookies, localStorage, IndexedDB, кэш и service worker'ы. Между профилями ничего не общее, у каждого свой прокси или VPN на сетевом уровне.
- **Отпечаток.** Canvas, WebGL, аудио, шрифты, экран, железо и язык подменяются по одному согласованному шаблону устройства на профиль (на уровне JavaScript, до скриптов страницы, в том числе в iframe и выделенных воркерах), значения не противоречат друг другу, стране прокси и часовому поясу.
- **Сеть.** Профиль с прокси или VPN не откатывается на твой реальный адрес: если туннель лежит, страницы не грузятся. WebRTC ограничен так, чтобы STUN не выдал IP.
- **Движок.** TLS-отпечаток мы не меняем (см. ограничения ниже).

## Проверено в настоящем приложении

Профиль за WireGuard VPN (Польша): [BrowserLeaks](https://browserleaks.com/webrtc) показывает *No Leak* (ни локального, ни публичного адреса через WebRTC), [CreepJS](https://abrahamjuliot.github.io/creepjs/) — часовой пояс страны VPN и закрытый WebRTC. Два профиля на одной машине получают разные отпечатки.

<table><tr>
<td width="50%"><img src="docs/checks/webrtc.jpg" alt="BrowserLeaks WebRTC: нет утечки"></td>
<td width="50%"><img src="docs/checks/creepjs.jpg" alt="CreepJS"></td>
</tr></table>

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

**Пресет MacBook (бесплатно).** В режиме «Антидетект» профиль может выглядеть как MacBook на Apple Silicon: платформа, User-Agent,
Client Hints, экран и видеокарта меняются вместе. Честная граница: шрифты и точная отрисовка текста остаются от твоей машины,
так что это Mac на вид, а не копия настоящего.

**ИИ-агент (бесплатно, на твоём API-ключе).** Агент в боковой панели работает в открытой вкладке: читает страницу, кликает, вводит
текст и листает, пока не выполнит задачу. Ключ лежит у тебя зашифрованным, запросы идут через прокси профиля. Текст страницы
считается ненадёжным вводом, рискованные клики (покупка, отправка, удаление, вход) ждут твоего подтверждения, а в поля пароля и
карты он не печатает вообще.

**Подсказки поиска (по умолчанию выключены).** Подсказки в адресной строке и на стартовой, запрос идёт через прокси профиля, без кук
и без реферера.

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

**Пароли.** Спрашиваем на каждом входе, храним зашифрованно средствами защищённого хранилища системы (Windows DPAPI, связка ключей macOS, libsecret в Linux), отдельно для каждого профиля.

**Внешний вид.** Темы — это данные, а не код: цвета, радиусы, шрифты, фон картинкой или видео, свободная
расстановка элементов шапки и стартовой. Темы переносятся одним файлом. Готовые — в папке
[themes](themes/README.md): скачал, импортировал, правишь под себя.

**История и закладки.** Свои у каждого профиля и **зашифрованы**, как пароли: список посещённых страниц — это и
есть то, что покупают у браузера приватности. Выключаются целиком или в отдельном профиле.

**Что ты отдаёшь наружу.** Страница самопроверки прямо в браузере: IP и страна через прокси, согласованность
языка, пояса и платформы, утечки WebRTC, хеши canvas и звука — и раздел «чего мы не прячем».

**Переезд с другого антидетекта.** Импорт профилей, выгруженных из других антидетект-браузеров: название, группа, заметки, прокси с паролем, языки, часовой пояс, экран, cookies. Сначала показываем, что поняли и что нет, и только потом что-то создаём.

**Портативный режим.** Файл-метка рядом с программой — и все данные живут там же, на флешке.

**Разовый профиль и паника.** Разовый исчезает целиком при выходе; паника закрывает браузер мгновенно и не
возвращает вкладки при следующем запуске.

---

## Чего Silas не умеет и не притворяется

Это честный список. Приватный браузер ловят на вранье один раз, и это навсегда.

- **Мы не меняем TLS- и HTTP/2-отпечаток.** Это уровень движка: тронуть его значит пересобирать Chromium. Серьёзный антифрод это видит. Наша подмена работает на уровне JavaScript и заголовков: против большинства проверок хватает, против всех нет.
- **Service worker и shared worker не подменяются.** Выделенные воркеры и iframe подменяются, два других вида воркеров всё ещё показывают реальное число ядер и язык тесту, который ищет именно это. Тесты отпечатка вроде CreepJS сообщают об этом как о несовпадении.
- **У шума есть цена.** Шум аудио и canvas делает отпечаток уникальным у профиля, и настойчивый тест может заметить сам факт шума.
- **Звонки через WebRTC не работают в профиле со скрытым WebRTC или с прокси.** Это цена того, что адрес не утекает: Meet, Discord в браузере и подобные сайты звонков требуют профиль с включённым WebRTC и без прокси.
- **Разделы профилей не зашифрованы.** Cookies и хранилище пишет Chromium, и в этот путь мы не лезем. Шифруются только секреты (пароли, пароли прокси, ключ Pro) защищённым хранилищем системы. Это защита от «украли файл», а не от того, кто сидит за этой машиной под твоей учётной записью.
- **Синхронизации между машинами нет и не будет.** У нас нет серверов, в этом весь смысл.
- **«Безлимит профилей» это про хранение.** На 8 ГБ одновременно живыми бывает примерно 5–15, остальные спят и памяти не едят. Мы не будем утверждать, что можно открыть сто сразу.
- **Расширения-кошельки не работают** (MetaMask, Phantom и подобные): ограничение Electron, объяснено выше. Их заменяет кошелёк через WalletConnect, подпись на телефоне.
- **Mac и Linux новые и проверены меньше Windows.** Сборки делает CI и они без подписи: macOS попросит разрешить запуск в настройках системы.
- **Установщики пока без подписи кода.** Windows SmartScreen покажет предупреждение: сертификат стоит денег, которых до первой выручки нет. Нажми «Подробнее», затем «Выполнить в любом случае», или собери из исходников.
- **Сам не обновляется.** Браузер только проверяет, вышла ли новая версия, и даёт ссылку. Скачать и поставить нужно руками: без подписи кода автообновление значило бы «скачай и запусти наш файл не глядя».
- **VPN: тот, что принесёшь ты.** Своих VPN-серверов у нас нет: конфиг твоего провайдера, хранится зашифрованным, трафик идёт через него. Туннель поднимает чужой open-source помощник (wireproxy): свой WireGuard писать не будем, криптография не место для самоделок.
- **Чат наполовину виден релею.** Текст зашифрован, но публичные Nostr-релеи видят, кто с кем и когда переписывается. Так устроен Nostr, это не наш недочёт.
- **Локальный API это не CDP.** Puppeteer и Playwright к нему не подключаются: отладочный порт Chromium даёт полный доступ ко всем страницам без токена, и мы не включаем его по умолчанию.
- **Прогрев только смотрит.** Он открывает сайты, листает, смотрит и делает паузы. Лайки, комментарии, подписки, публикации и вход в аккаунты он не делает и делать не будет: автоматическая активность с множества аккаунтов это манипуляция платформой.

---

## Установка

Скачай файл для своей системы из [Releases](../../releases):

| Система | Файл |
|---|---|
| Windows 10/11 (x64) | `Silas-x.y.z-setup.exe` |
| macOS, Apple Silicon | `Silas-x.y.z-mac-arm64.dmg` |
| macOS, Intel | `Silas-x.y.z-mac-x64.dmg` |
| Linux (x64) | `Silas-x.y.z-linux-x86_64.AppImage` или `Silas-x.y.z-linux-amd64.deb` |

**Windows.** Запусти установщик. Ставится **в твою папку пользователя, без прав администратора**. SmartScreen предупредит
(«Windows защитила ваш компьютер»): у установщика пока нет подписи кода. Нажми **Подробнее, затем Выполнить в любом случае** или собери из исходников (ниже).

**macOS.** Открой `.dmg` и перетащи Silas в «Программы». Приложение пока не нотаризовано Apple (это стоит $99 в год), поэтому macOS блокирует его при первом запуске.
Сделай один раз одно из двух:

1. Попробуй открыть Silas. Если macOS пишет, что не удалось его проверить («Файл Silas не был открыт»), нажми **«Готово»**, а не синюю кнопку «Переместить в Корзину», затем открой **Системные настройки, Конфиденциальность и безопасность**, прокрути в самый низ и нажми **«Всё равно открыть»** рядом с «Silas заблокирован», подтверди паролем или Touch ID. В macOS 15 и новее старый способ «правый клик, Открыть» не работает: нужна именно эта кнопка.
2. Если macOS пишет **«Silas повреждён и не может быть открыт»** (файл целый, так Apple Silicon сообщает о скачанном приложении без подписи), выполни в Терминале и открой приложение снова:

   ```
   xattr -cr /Applications/Silas.app
   ```

   Если всё равно «повреждён», добавь локальную подпись (бесплатно, секунда):

   ```
   codesign --force --deep --sign - /Applications/Silas.app
   ```

macOS может один раз попросить пароль от Mac для «Silas Safe Storage»: это запись в Связке ключей, где Silas хранит ключ шифрования твоих паролей и ключа Pro. Введи пароль и выбери **«Всегда разрешать»**; Silas никуда его не отправляет.

Чтобы удалить, перетащи Silas из «Программ» в Корзину. Твои данные остаются в `~/Library/Application Support/silas`, пока ты сам не удалишь эту папку.

**Linux.** AppImage: `chmod +x Silas-*.AppImage`, затем запусти. Debian и Ubuntu: `sudo apt install ./Silas-*-linux-amd64.deb`.
Для хранения секретов нужна системная связка ключей (libsecret, например GNOME Keyring или KWallet); без неё браузер честно скажет, что шифрование недоступно,
а не станет писать секреты открытым текстом.

При первом запуске браузер показывает **16-значный номер**. Это ключ от приложения: его спрашивают при входе, и к нему привязан Pro, а не к устройству.
Сохрани его. Восстановить номер нельзя: у нас нет ни твоей почты, ни тебя.

Твои данные (профили, cookies, пароли, темы) лежат здесь:

- Windows: `%APPDATA%\silas`
- macOS: `~/Library/Application Support/silas`
- Linux: `~/.config/silas`

Удаление программы данные **не трогает**: молча стереть чужие аккаунты было бы подлостью. Чтобы удалить всё, удали эту папку руками.

---

## Pro

Ядро бесплатно навсегда, включая **безлимит профилей**. Pro — это удобства сверху:

- импорт cookies (JSON / Netscape) в профиль;
- прогрев профиля: план на несколько дней, сколько сессий в день, сколько минут в сессии и активные часы; профиль ходит по обычным сайтам и лентам, как человек (листает, смотрит, делает паузы), и набирает историю и cookies. Лайки, комментарии и вход в аккаунты он не делает;
- панель Клода и ГПТ;
- массовые операции в «Все профили»: сон, группа, прокси, удаление, проверка IP;
- шаблоны отпечатков по странам: язык, часовой пояс и экран одним выбором;
- синхронизатор окон: клик и прокрутка в ведущем окне повторяются в остальных выбранных профилях;
- сценарии: свой JS на открытой странице, по кнопке;
- локальный API на 127.0.0.1 с токеном;
- P2P-чат на Nostr;
- VPN на профиль из своего конфига WireGuard, менеджер этих конфигов и ротация на следующий конфиг, когда туннель мёртв.

Когда срок Pro заканчивается, платные функции выключаются (VPN-туннель не поднимается, платные разделы пропадают), но ничего не удаляется:
профили, конфиги и настройки остаются и возвращаются с новым ключом. Сам браузер и профили без VPN продолжают работать.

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
npm run vendor         # скачать VPN-помощник для твоей системы (wireproxy, с проверкой sha256)
npm run build          # сборка
npm start              # собрать и запустить
npm run dist:win        # папка приложения для Windows (release/win-unpacked)
npm run dist:mac       # dmg для macOS (запускать на Mac)
npm run dist:linux     # AppImage и deb (запускать на Linux)
```

Нужен Node 24+ (npm идёт с ним). Код на TypeScript и Svelte, движок Electron. Значения для Pro (публичные ключи проверки, адрес сервера покупки, ID проекта WalletConnect)
берутся из `.env` при сборке: скопируй `.env.example` в `.env` и впиши нужное; без них сборка работает, Pro остаётся «Бесплатно».
Комментарии в коде объясняют **почему** так сделано, а не что делает строка, их стоит читать, а не только код.

В установщик попадает ровно приложение: список файлов задан в `electron-builder.yml`, всё остальное (исходники, заметки, секреты, серверная часть) в сборку не идёт.

---

## Лицензия

[MIT](LICENSE) — бери, пользуйся, меняй, продавай; сохрани строку об авторстве и не жди гарантий.

**Открыто всё.** Закрытых модулей нет и не планируется: Pro — это честный флаг, который видно прямо в исходниках,
и мы его не прячем. Да, его можно выпилить. Кто хочет не платить — не заплатит; остальные платят за готовую
сборку, обновления и за то, что не надо возиться. Поэтому и цена такая. Прятать проверку хитрее — тратить силы
не на то, а закрытый модуль внутри браузера приватности вызывал бы ровно те вопросы, от которых мы уходим.

---

## Поддержать проект

Silas бесплатный и без инвесторов. Если он тебе полезен, можно поддержать криптой. Это пожертвование и к Pro отношения не имеет.

**Биткоин (BTC)**: отправляй только BTC, по сети **Bitcoin**:

```
bc1qgmrpdl3f3wv5aj664ujja4uh7rf7ef0rc4gkxz
```

**BNB Smart Chain (BSC)**: отправляй **BNB** или **USDT (BEP-20)**, по сети **BNB Smart Chain**:

```
0xd111C159bF6c0cAD6C5E26205Ff2c71731ff3d2e
```

Простыми словами: сначала выбери сеть, потом вставь адрес. Если биржа спрашивает сеть, для первого адреса выбери **Bitcoin**, для второго **BNB Smart Chain (BEP20)**.
Любую другую сеть, включая старую BNB Beacon Chain (BEP2), Ethereum и TRON, использовать нельзя: монета, отправленная не в ту сеть, теряется навсегда, и никто
не сможет её вернуть. Если сомневаешься, сначала отправь небольшую тестовую сумму.
