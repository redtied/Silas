<a id="en"></a>

<div align="center">

<img src="build/icon.png" width="112" alt="Silas">

# Silas

**English** · [Русский](#ru)

**An open-source browser with unlimited free profiles.**

Separate sessions · Antidetect fingerprints · Proxy or VPN per profile · Built-in ad blocking · Local profile storage

**[Official website](https://redtied.github.io/Silas/en.html)** · **[Download for Windows, macOS or Linux](https://github.com/redtied/Silas/releases/latest)**

[Features](#features) · [Fingerprint and diagnostics](#checks) · [Installation](#install) · [Pro](#pro) · [Support the project](#support) · [Поддержать проект](#support-ru)

</div>

---

## What is Silas?

Keep work and personal browsing apart, organise client projects and test your own websites in separate sessions. Each Silas profile has its own cookies, site storage, bookmarks and network settings.

Profiles live on your computer. You can start without an email address and create as many profiles as you need. **The free edition has no profile limit.** Choose **Privacy** for one shared fingerprint or **Antidetect** to give every profile its own. Pro adds tools for managing profiles in bulk, country templates, profile warm-up, WireGuard support and built-in chat panels.

Silas runs on **Windows, macOS and Linux**. It uses Chromium through Electron, with a TypeScript and Svelte interface. The source is available under the [MIT licence](LICENSE).

---

## Inside Silas

<img src="docs/demo.gif" width="860" alt="Switching between two Silas profiles on the same page">

<table>
<tr>
<td width="50%"><img src="docs/themes/steel.jpg" alt="Steel"><br><sub><b>Steel</b></sub></td>
<td width="50%"><img src="docs/themes/galaxy.jpg" alt="Galaxy"><br><sub><b>Galaxy</b></sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/themes/terminal.jpg" alt="Terminal"><br><sub><b>Terminal</b></sub></td>
<td width="50%"><img src="docs/themes/brig.jpg" alt="The Brig"><br><sub><b>The Brig</b></sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/themes/last-supper.jpg" alt="The Last Supper"><br><sub><b>The Last Supper</b></sub></td>
<td width="50%"><img src="docs/themes/school-of-athens.jpg" alt="The School of Athens"><br><sub><b>The School of Athens</b></sub></td>
</tr>
</table>

The six themes above use the same start page. In *The Brig* the ship moves with the waves. Other themes add rain, light or a trail of stars that follows the pointer. The gallery includes works by Ivan Aivazovsky, Leonardo da Vinci and Raphael.

Choose a background, adjust the font and corner radius, then arrange the toolbar and start page. Themes are JSON files. Download [Ash](themes/ash.json), [Acid](themes/acid.json) or [Depth](themes/depth.json) from the [theme collection](themes/README.md) and open **Settings → Appearance → Import theme**.

---

## Profiles and memory

Save as many profiles as you need and open only the ones you are using. The tab sleep feature unloads inactive pages from memory and lets you reopen them later.

---

## How it works

- **Session isolation.** Each profile uses a persistent Electron partition (`persist:profile-N`) with separate cookies, local storage, IndexedDB, cache and service workers.
- **Diagnostics.** The internal profile check reports selected browser and network properties. It cannot describe every web context or establish whether a site will recognise an account.
- **Network.** Proxies and WireGuard tunnels are assigned to individual profiles. Connection-failure handling and WebRTC restrictions depend on the configuration; test your own setup.
- **Fingerprint.** In Antidetect mode each profile derives its platform, User-Agent, Client Hints, screen, languages, time zone, CPU cores, memory and GPU from its seed. The values are applied in pages and workers and stay the same between launches; any field can be set by hand. Fonts and exact rendering still come from your system.
- **Engine.** Chromium handles rendering and the network stack. Silas manages profiles, browser controls, filtering and per-profile settings.

<a id="checks"></a>

## Fingerprint and diagnostics

Silas 1.0.3 brings back the **Antidetect** mode next to **Privacy**. Privacy uses one shared fingerprint. Antidetect gives each profile its own platform, User-Agent, Client Hints, screen, languages, time zone, CPU cores, memory and GPU, built from the profile seed. The **Fingerprint** tab shows these values and a consistency summary that flags mismatches a site could notice. Use [BrowserLeaks](https://browserleaks.com/webrtc) and the internal profile check to inspect your own configuration; no diagnostic result guarantees anonymity or complete leak protection, and sites may still recognise a device or an account.

---

<a id="features"></a>

## Features

### A workspace for each profile

**Separate sessions.** Each profile has its own cookies, cache, local storage, IndexedDB and service workers. Duplicate a profile to reuse its settings. The copy starts with empty site storage, so you can sign in to a different account.

**The right account for a link.** Pin a domain to a profile. If you open that site elsewhere, Silas asks whether to switch. You stay in control of which account opens the page.

**A library you can search.** Add avatars, colour labels and notes. Group profiles by project, find one by name or use a disposable profile for a single session. When importing profiles, you can review what Silas recognised before creating them.

**Sleeping tabs and profiles.** Keep a project open while you work on something else. Silas can unload idle pages to release memory and keep their tabs in place. The default idle timer is 30 minutes. On return, Silas reloads the page and tries to restore your scroll position. Save unfinished forms before putting a tab to sleep.

### Browser profiles and connections

**Privacy controls.** Review the settings for each profile and use the built-in diagnostic to understand its limits. Results vary by website and browser context.

**Fingerprint modes.** Choose **Privacy** for one shared fingerprint or **Antidetect** for a separate one per profile. In Antidetect mode the platform, User-Agent, Client Hints, screen, languages, time zone, CPU cores, memory and GPU come from the profile seed, so they stay the same between launches. Pick a device from the built-in database or set any field by hand. A consistency summary points out mismatches a site could notice.

**Matching the proxy.** Optionally match the time zone, language and geolocation to the proxy’s country. A proxy check records the country, time zone and location of the exit IP, and the profile can follow it. Silas can also rewrite Client Hints so the headers agree with `navigator.userAgentData`.

**Country templates (Pro).** Pick a country to set language, time zone and screen in one step. A template does not make a profile “local”: the proxy still determines the IP.

**Profile warm-up (Pro).** A profile can visit ordinary sites in background tabs, scrolling and pausing, so a new profile has history and cookies. Run it once or schedule several days with a number of sessions a day. Warm-up only browses: it does not click, like, comment, follow or sign in to accounts. A plan runs while Silas is open.

**Profile check.** Open **What you give away** to see selected browser values and local WebRTC candidates in the internal profile tab. A proxy check sends one request to ip-api.com through the proxy and reports the exit IP, country, city and time zone. It also notes whether the address looks like a data centre, a proxy or a mobile network. This is not a full network or fingerprint test.

**Proxy library.** Import HTTP and SOCKS5 proxies, including authenticated connections, and check several entries together. Assign a proxy to a profile. Language, time zone and geolocation can follow the proxy’s country or be set by hand.

**WireGuard VPN (Pro).** Import a configuration from your provider. Each connected profile runs its own tunnel through [wireproxy](https://github.com/windtf/wireproxy). Other applications keep their existing routes. Silas also supports switching to the next saved configuration if a tunnel becomes unavailable.

**Ad and tracker blocking.** The blocker filters network requests and hides matching elements on the page. It uses EasyList, EasyPrivacy, uBlock Origin lists and RU AdList. You can add exceptions for individual domains.

**Passwords and browsing data.** Saved passwords are protected by system secure storage. History and bookmarks stay in the profile; you can turn history off separately.

**Disposable profiles and quick exit.** A disposable profile is removed when its session ends. The quick-exit command closes Silas and skips tab restoration at the next launch.

**Memory use.** In a pre-release Windows 1.0.2 test on an 8 GB machine, 10 lightweight local test tabs used 632 MiB of private committed memory, 30 used 1,242 MiB and 45 used 1,707 MiB. Putting 44 of them to sleep brought that figure down to 452 MiB. This is a controlled synthetic test, not a result for all websites.

### Backups and moving between computers

A **settings backup** includes your profile list, themes, layouts, avatars and proxy library without passwords. Schedule these backups to keep a copy of your setup.

A **full backup** also includes cookies and site storage. Create it manually and protect it with a password. Keep that password and your Silas number separately. A full backup can contain active sessions.

For older Windows portable builds, the browser stores data in `SilasData` beside its outer executable. In an unpacked build, the `silas-portable.txt` marker enables the same mode. If portable storage is unavailable, the browser refuses to start instead of writing profile data into the regular OS directory. Secrets protected by your Windows account may only open on the original machine.

### Search, languages and extensions

- **Search suggestions** are optional. Enable them for the address bar and the start page.
- **Page translation** sends page text to the configured provider. In v1.0.1 you can connect a LibreTranslate server or use DeepL with an API key. Development builds default to Google if there are no saved translation settings.
- **Extensions** load from unpacked folders. Extension storage is separate per profile. Compatibility depends on the Chrome APIs available in Electron.

### AI beside the page

The **AI agent** is available on the free plan with your own provider API key. Ask it to find a passage in a long document or compare entries on a page. It can read page content, click and scroll. You can stop the task from the panel. Your provider may charge for API usage and receive text from the current page.

The **Claude and ChatGPT panels** in Pro let you sign in to the services directly and keep a conversation alongside the page you are reading. They use your account with the service.

### Wallet, messaging and migration

**WalletConnect.** Enable the wallet for a chosen profile to connect a compatible site to a mobile wallet. Signing takes place on the phone. The private key stays in the wallet. Sites must request account access separately; WalletConnect is unavailable in protected profiles until its relay supports their route. For source builds, set `SILAS_WC_PROJECT` in your local `.env` file.

**Encrypted chat (Pro).** Messages travel through public Nostr relays. The message body is encrypted. Relays can see metadata such as public identifiers and message times.

**Import from another browser.** Silas previews supported profile data before creating profiles. The available fields depend on the export format.

---

## Privacy and compatibility

See [data and network services](PRIVACY.md#en) for the distinction between local profile data, update checks, filtering lists, optional services and the website.

| Area | Scope |
| --- | --- |
| Device information | In Antidetect mode, selected attributes in pages and workers come from the profile fingerprint; fonts, exact rendering and the network stack still come from your system. Sites may still recognise accounts or devices. Silas does not guarantee anonymity. |
| WebRTC | Restrictions on real-time connections can affect browser calls and video meetings. |
| Local data | The 1.0.3 build enables native Chromium cookie encryption. Other site storage is not encrypted by this feature; older cookies may remain unencrypted until rewritten. Protect your OS account and backups. |
| Sync | Profiles stay local. Use a backup to move your setup to another computer. Window synchronisation in Pro operates on selected open windows. |
| Extensions | Some Chrome extensions require APIs unavailable in Electron. |
| Site sign-in | Sites decide which sign-in methods and browsers to accept. Apple system passkeys are not supported in the current ad-hoc macOS build; use another method when the site offers one. |
| Background connections | Filter lists, updates and enabled services may use the network. The profile's proxy is not a guarantee about application-wide connections. See [PRIVACY.md](PRIVACY.md#en). |
| Local API | The Pro API listens on `127.0.0.1` and uses an access token. It exposes Silas commands. Chromium remote debugging is disabled by default. |

---

<a id="install"></a>

## Download and first launch

Choose your package from the **[latest GitHub release](https://github.com/redtied/Silas/releases/latest)** or the [website](https://redtied.github.io/Silas/en.html#docs). The table links to the published [v1.0.3 release](https://github.com/redtied/Silas/releases/tag/v1.0.3), released on 30 December 2026.

| System | Package | Installation |
| --- | --- | --- |
| Windows 10/11, x64 | [Silas-1.0.3-win-x64-setup.exe](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-win-x64-setup.exe) | Run the branded installer for your Windows account. |
| macOS, Apple silicon | [Silas-1.0.3-mac-arm64.dmg](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-mac-arm64.dmg) | Open the disk image and drag Silas to Applications. |
| macOS, Intel | [Silas-1.0.3-mac-x64.dmg](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-mac-x64.dmg) | Open the disk image and drag Silas to Applications. |
| Linux, x64 | [Silas-1.0.3-x86_64.AppImage](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-x86_64.AppImage) or [Silas-1.0.3-linux-amd64.deb](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-linux-amd64.deb) | Make the AppImage executable or install the Debian package with your package manager. |

1. On first launch, **save your 16-digit Silas number** in a password manager. It grants access to your account. There is no email reset. Keep it out of screenshots.
2. Select **New profile**, give it a name and choose a colour.
3. Open a site. Create another profile and open the same site to see how independent sessions work.

<details>
<summary>Installation notes, updates and local files</summary>

The Windows release contains only the branded installer, without a portable package. The installer does not have a publisher signature. Windows and macOS may display security warnings. Download only from the official release page and compare the file's SHA-256 digest with the published digest.

**macOS:** Copy Silas into Applications. Read the [installation guide](build/Install.txt) to verify the DMG and diagnose startup problems. New DMGs include this TXT file. The new build has an ad-hoc signature, not an Apple Developer ID signature or notarization. System passkeys require a future signed build with Apple's browser permission. Do not ignore security or corrupted-file warnings.

On Linux, use a system keyring for saved secrets. The v1.0.3 release includes a modern AppImage runtime, the [Silas-1.0.3-x86_64.AppImage.zsync](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-x86_64.AppImage.zsync) update sidecar and a Debian package. The AppImageHub review of this new release is still pending. Back up profiles before updating.

| System | Default data location |
| --- | --- |
| Windows | `%APPDATA%\silas` |
| macOS | `~/Library/Application Support/silas` |
| Linux | `~/.config/silas` |

</details>

---

<a id="pro"></a>

## Silas Pro

**Free** includes unlimited profiles, individual proxies, Privacy and Antidetect fingerprint modes, browser privacy controls, ad blocking, sleeping tabs, backups, themes and the AI agent with your own key.

**Pro** adds tools for managing several profiles at once.

| Area | Included in Pro |
| --- | --- |
| Profile manager | Group several profiles, change proxies, put profiles to sleep or check their IP addresses together. |
| Connections | Manage WireGuard configurations and assign one to a profile. |
| Fingerprints | Apply a country template that sets language, time zone and screen in one choice. |
| Warm-up | Let a profile browse ordinary sites in the background, once or on a multi-day plan, so a new profile has history and cookies. It only browses: no clicks, likes or sign-ins. |
| Profile import | Review supported profile data and reuse saved settings. |
| Windows | Synchronise clicks and scrolling across selected windows. |
| Developer tools | Save page scripts and use the token-protected local API. |
| Communication | Open Claude or ChatGPT beside a page and use encrypted messaging over Nostr relays. |

| Term | 30 days | 90 days | 180 days | 365 days |
| --- | ---: | ---: | ---: | ---: |
| Pro | $5 | $13 | $24 | $45 |

Check the Pro screen for current terms. When Pro expires, your profiles and settings stay on the device. Pro connections, including WireGuard tunnels, require an active subscription.

**Activation.** The Silas purchase service handles the order and issues a signed key. The browser verifies the signature and expiry date locally. An existing key can be verified offline.

---

<a id="build"></a>

## Build from source

Silas uses Electron, TypeScript and Svelte. With Node.js 24 and npm installed, run the following from the repository root.

```sh
npm ci
npm run check
npm test
npm start
```

The source launcher prepares a separate cookie-encrypted Electron runtime without modifying the dependency binary. Before opening an existing profile folder, Silas asks before enabling encryption. Back up first and do not reopen encrypted profile data with older builds.


For WireGuard support, run `npm run vendor` before starting Silas. The script checks the reviewed helper and, if missing, builds it from a pinned upstream revision and dependency patch with Go 1.27.5. Release builds use a verified Linux builder. See [CONTRIBUTING.md](CONTRIBUTING.md) for the source layout and test workflow.

Use `npm run build` to compile the application without launching it. Optional configuration is documented in [`.env.example`](.env.example). The free edition runs without these values.

| Command | Output |
| --- | --- |
| `npm run dist:win` | Branded Windows x64 setup (Tauri) in `release/` |
| `npm run dist:win:dir` | Unpacked Windows application in `release/win-unpacked/` |
| `npm run dist:mac` | macOS disk images |
| `npm run dist:linux` | AppImage, .zsync sidecar and Debian package (Linux runner with `zsyncmake` and `readelf`) |

For the branded setup, install Rust with the Windows MSVC toolchain and run `npm ci --prefix installer` before `npm run dist:win`.

---

## Licence

Silas is distributed under the [MIT licence](LICENSE). You can inspect, modify and distribute the code with the copyright and licence notice included.

---

<a id="support"></a>

## Support the project

If you use Silas, a star on [GitHub](https://github.com/redtied/Silas) helps other people find it. You can also [report a bug or suggest a feature](https://github.com/redtied/Silas/issues/new/choose), contribute a theme or test a release on your operating system.

For security issues, please [send a private report](SECURITY.md).

### Donations

Donations support development and are separate from a Pro subscription.

**Bitcoin (BTC) · Bitcoin network**

```
bc1qgmrpdl3f3wv5aj664ujja4uh7rf7ef0rc4gkxz
```

**BNB and USDT (BEP-20) · BNB Smart Chain**

```
0xd111C159bF6c0cAD6C5E26205Ff2c71731ff3d2e
```

Check that the network matches the one listed for the address.

[MIT licence](LICENSE) · [Back to top](#en) · [Русская версия](#ru)

---

<a id="ru"></a>

<div align="center">

<img src="build/icon.png" width="112" alt="Silas">

# Silas

[English](#en) · **Русский**

**Браузер с открытым кодом и неограниченным числом бесплатных профилей.**

Отдельные сессии · Отпечаток «Антидетект» · Прокси или VPN для каждого профиля · Блокировка рекламы · Локальное хранение данных

**[Официальный сайт](https://redtied.github.io/Silas/)** · **[Скачать для Windows, macOS или Linux](https://github.com/redtied/Silas/releases/latest)**

[Возможности](#features-ru) · [Отпечаток и диагностика](#checks-ru) · [Установка](#install-ru) · [Pro](#pro-ru) · [Поддержать проект](#support-ru)

</div>

---

## Что такое Silas

Отделяй рабочие аккаунты от личных, организуй клиентские проекты или тестируй свои сайты в независимых сессиях. У каждого профиля Silas свои cookies, данные сайтов, закладки и сетевые настройки.

Профили хранятся на компьютере. Для первого запуска не нужна электронная почта. **В бесплатной версии нет лимита на количество профилей.** Выбери «Приватность» с общим отпечатком или «Антидетект», где у каждого профиля свой. В Pro доступны групповые операции, шаблоны стран, прогрев профилей, WireGuard и встроенные панели чатов.

Silas работает на **Windows, macOS и Linux**. В основе браузера Chromium и Electron. Интерфейс написан на TypeScript и Svelte, исходный код доступен по [лицензии MIT](LICENSE).

---

## Как выглядит Silas

<img src="docs/demo.gif" width="860" alt="Переключение между двумя профилями Silas">

<table>
<tr>
<td width="50%"><img src="docs/themes/steel.jpg" alt="Сталь"><br><sub><b>Сталь</b></sub></td>
<td width="50%"><img src="docs/themes/galaxy.jpg" alt="Галактика"><br><sub><b>Галактика</b></sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/themes/terminal.jpg" alt="Терминал"><br><sub><b>Терминал</b></sub></td>
<td width="50%"><img src="docs/themes/brig.jpg" alt="Бриг"><br><sub><b>Бриг</b></sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/themes/last-supper.jpg" alt="Тайная вечеря"><br><sub><b>Тайная вечеря</b></sub></td>
<td width="50%"><img src="docs/themes/school-of-athens.jpg" alt="Афинская школа"><br><sub><b>Афинская школа</b></sub></td>
</tr>
</table>

На скриншотах одна и та же стартовая страница в шести темах. В «Бриге» корабль качается на волнах. В других темах идёт дождь, меняется освещение или за курсором тянется звёздный след. В галерее есть работы Ивана Айвазовского, Леонардо да Винчи и Рафаэля.

Можно выбрать фон, шрифт и радиус скругления, переставить кнопки на панели и элементы стартовой страницы. Темы хранятся в JSON. Скачай [Ash](themes/ash.json), [Acid](themes/acid.json) или [Depth](themes/depth.json) из [коллекции](themes/README.md) и открой **Настройки → Внешний вид → Импорт темы**.

---

## Профили и память

Количество сохранённых профилей не ограничено. Неактивные страницы можно выгружать из памяти и открывать снова по мере необходимости.

---

## Как это устроено

- **Изоляция сессий.** Для каждого профиля Electron создаёт отдельный раздел `persist:profile-N`. У него свои cookies, локальное хранилище, IndexedDB, кеш и сервис-воркеры.
- **Диагностика.** Встроенная проверка показывает отдельные параметры браузера и подключения. Она не охватывает все веб-контексты и не определяет, распознает ли сайт аккаунт.
- **Сеть.** Прокси и туннели WireGuard назначаются отдельным профилям. Обработка отказа соединения и настройки WebRTC зависят от конфигурации; проверяй своё подключение.
- **Отпечаток.** В режиме «Антидетект» платформа, User-Agent, Client Hints, экран, языки, часовой пояс, ядра процессора, память и видеокарта собираются из зерна профиля. Значения применяются в страницах и воркерах и не меняются между запусками; любое поле можно задать вручную. Шрифты и точная отрисовка остаются от твоей системы.
- **Движок.** Chromium отвечает за отрисовку страниц и сетевые соединения. Silas управляет профилями, интерфейсом, фильтрацией запросов и настройками каждой сессии.

<a id="checks-ru"></a>

## Проверка в BrowserLeaks и CreepJS

В версии 1.0.3 вернулся режим «Антидетект» рядом с «Приватностью». «Приватность» использует один общий отпечаток. «Антидетект» даёт каждому профилю свои платформу, User-Agent, Client Hints, экран, языки, часовой пояс, ядра, память и видеокарту, которые собираются из зерна профиля. Вкладка «Отпечаток» показывает эти значения и сводку согласованности с расхождениями, которые может заметить сайт. Используйте [BrowserLeaks](https://browserleaks.com/webrtc) и внутреннюю проверку профиля для диагностики своей конфигурации; результат не гарантирует анонимность или отсутствие всех утечек, а сайты могут распознать устройство или аккаунт.

---

<a id="features-ru"></a>

## Возможности

### Что хранится в профиле

**Отдельная сессия.** У каждого профиля свои cookies, кеш, локальное хранилище, IndexedDB и сервис-воркеры. Если уже настроил удобный профиль, создай его копию. Настройки перенесутся, а хранилище сайтов будет пустым. Можно сразу войти в другой аккаунт.

**Правила для ссылок.** Закрепи рабочий сайт за нужным профилем. Если откроешь его в личном, Silas предложит перейти в рабочий. Выбор останется за тобой.

**Менеджер профилей.** Добавляй аватарки, цветовые метки и заметки. Собери профили одного проекта в группу, найди нужный по имени или создай одноразовый профиль на одну сессию. При импорте Silas сначала покажет, какие данные удалось распознать.

**Сон вкладок и профилей.** Можно оставить открытым целый проект и заняться другим. Silas выгрузит неактивные страницы из памяти, а вкладки останутся на своих местах. По умолчанию таймер сна установлен на 30 минут. При возвращении браузер заново загрузит страницу и попробует восстановить положение прокрутки. Перед сном вкладки сохрани незаконченные формы.

### Параметры браузера и подключения

**Настройки приватности.** Проверь параметры каждого профиля и их ограничения во встроенной диагностике. Результаты могут отличаться в зависимости от сайта и веб-контекста.

**Режимы отпечатка.** Выбери «Приватность» с общим отпечатком или «Антидетект» с отдельным для каждого профиля. В «Антидетекте» платформа, User-Agent, Client Hints, экран, языки, часовой пояс, ядра, память и видеокарта собираются из зерна профиля, поэтому не меняются между запусками. Устройство можно выбрать из базы или задать любое поле вручную. Сводка согласованности показывает расхождения, которые может заметить сайт.

**Согласование с прокси.** Часовой пояс, язык и геолокацию можно привязать к стране прокси. Проверка прокси запоминает страну, пояс и место выходного адреса, и профиль может им следовать. Ещё Silas умеет переписывать Client Hints, чтобы заголовки совпадали с `navigator.userAgentData`.

**Шаблоны стран (Pro).** Выбери страну, и язык, часовой пояс и экран задаются одним действием. Шаблон не делает профиль «тамошним»: адрес по-прежнему определяет прокси.

**Прогрев профиля (Pro).** Профиль сам заходит на обычные сайты в фоновых вкладках, листает страницы и делает паузы, чтобы у нового профиля появились история и cookies. Можно запустить один проход или составить план на несколько дней с числом сессий в день. Прогрев только просматривает: он не нажимает кнопки, не ставит лайки, не комментирует, не подписывается и не входит в аккаунты. План работает, пока запущен Silas.

**Проверка профиля.** В разделе «Что ты отдаёшь наружу» видны отдельные параметры браузера и локальные кандидаты WebRTC во внутренней вкладке профиля. Проверка прокси отправляет один запрос к сервису ip-api.com через сам прокси и показывает выходной IP, страну, город и часовой пояс. Ещё она отмечает, похож ли адрес на дата-центр, прокси или мобильную сеть. Это не полная проверка сети или отпечатка.

**Библиотека прокси.** Импортируй HTTP- и SOCKS5-прокси, в том числе с авторизацией. Несколько подключений можно проверить за один раз. Для каждого профиля можно выбрать свой прокси. Язык, часовой пояс и геолокация могут следовать стране прокси или задаваться вручную.

**WireGuard VPN (Pro).** Импортируй конфигурацию своего провайдера. У каждого подключённого профиля свой туннель через [wireproxy](https://github.com/windtf/wireproxy). Остальные программы продолжают работать через свои подключения. Если туннель недоступен, Silas поддерживает переход к следующей сохранённой конфигурации.

**Блокировка рекламы и трекеров.** Блокировщик фильтрует сетевые запросы и скрывает элементы страниц. Используются EasyList, EasyPrivacy, списки uBlock Origin и RU AdList. Исключения можно добавить для отдельных доменов.

**Пароли и данные браузера.** Сохранённые пароли защищает системное хранилище. История и закладки остаются в профиле. Запись истории можно отключить отдельно.

**Одноразовые профили и быстрый выход.** Одноразовый профиль удаляется по завершении сессии. Команда быстрого выхода закрывает Silas и отключает восстановление вкладок при следующем запуске.

**Расход памяти.** В предрелизном тесте 1.0.2 на Windows с 8 ГБ RAM десять лёгких локальных вкладок занимали 632 МиБ частной выделенной памяти, 30 вкладок - 1242 МиБ, 45 - 1707 МиБ. После сна 44 вкладок осталось 452 МиБ. Это синтетический тест, а не результат для любых сайтов.

### Резервные копии и перенос данных

**Копия настроек** сохраняет список профилей, темы, расположение элементов, аватарки и библиотеку прокси без паролей. Создание таких копий можно запланировать по расписанию.

**Полная копия** дополнительно включает cookies и хранилище сайтов. Она создаётся вручную и защищается паролем. Внутри могут оставаться активные сессии. Сохрани пароль от копии и номер Silas отдельно.

Ранее выпущенные портативные сборки Windows хранят данные в папке `SilasData` рядом с внешним EXE. Для распакованной версии этот режим включается файлом `silas-portable.txt` рядом с программой. Если переносимое хранилище недоступно, браузер прекращает запуск, чтобы не записывать профили в обычную папку ОС. Для доступа к секретам, которые защищены учётной записью Windows, может понадобиться исходный компьютер.

### Поиск, перевод и расширения

- **Поисковые подсказки** можно включить для адресной строки и стартовой страницы.
- **Переводчик** отправляет текст страницы выбранному сервису. В версии 1.0.1 можно подключить сервер LibreTranslate или DeepL со своим API-ключом. В версии для разработки при отсутствии сохранённых настроек переводчика выбран Google.
- **Расширения** загружаются из распакованных папок. У каждого профиля своё хранилище расширений. Совместимость зависит от поддержки API Chrome в Electron.

### ИИ рядом со страницей

**ИИ-агент** доступен в бесплатной версии со своим API-ключом. Попроси его найти нужный фрагмент в длинном документе или сравнить записи на странице. Агент умеет читать страницу, нажимать кнопки и прокручивать содержимое. Задачу можно остановить из панели. Провайдер модели может получать текст страницы и взимать плату за запросы.

**Панели Claude и ChatGPT** в Pro открываются рядом с сайтом. Например, можно читать статью и обсуждать её в соседней панели. Входишь в свой аккаунт прямо на сайте сервиса.

### Кошелёк, переписка и перенос профилей

**WalletConnect.** Включи кошелёк для выбранного профиля, чтобы связать совместимый сайт с мобильным кошельком. Подписание происходит на телефоне. Приватный ключ остаётся в кошельке. При сборке из исходников укажи `SILAS_WC_PROJECT` в локальном файле `.env`.

**Зашифрованный чат (Pro).** Сообщения проходят через публичные ретрансляторы Nostr. Содержимое сообщений зашифровано. Ретрансляторам доступны метаданные, включая публичные идентификаторы и время отправки.

**Перенос профилей.** Silas предварительно показывает поддерживаемые данные перед созданием профилей. Набор полей зависит от формата импорта.

---

## Приватность и совместимость

В разделе [данные и сетевые службы](PRIVACY.md#ru) описано, что хранится локально, какие запросы связаны с обновлениями, фильтрами и подключёнными сервисами.

| Область | Что важно знать |
| --- | --- |
| Данные устройства | В режиме «Антидетект» часть параметров в страницах и воркерах берётся из отпечатка профиля; шрифты, точная отрисовка и сетевой стек остаются от системы. Сайты могут распознавать аккаунты и устройства. Silas не гарантирует анонимности. |
| WebRTC | Ограничения соединений в реальном времени могут влиять на звонки и видеоконференции. |
| Локальные данные | В сборке 1.0.3 включено штатное шифрование cookies Chromium. Остальные данные сайтов не шифруются этой функцией; старые cookies могут оставаться незашифрованными до перезаписи. Защити учётную запись системы и резервные копии. |
| Синхронизация | Профили хранятся локально. Для переноса на другой компьютер используй резервную копию. Синхронизация окон в Pro работает между выбранными открытыми окнами. |
| Расширения | Некоторым расширениям Chrome нужны API, недоступные в Electron. |
| Вход на сайты | Сайты сами определяют допустимые способы входа. Системные ключи доступа Apple в текущей macOS-сборке с подписью ad-hoc не поддерживаются; можно выбрать другой способ, если сайт его предлагает. |
| Фоновые соединения | Фильтры, обновления и подключённые сервисы могут обращаться к сети. Прокси профиля не гарантирует маршрутизацию всех запросов приложения. Подробнее в [PRIVACY.md](PRIVACY.md#ru). |
| Локальный API | API в Pro работает на `127.0.0.1` и требует токен доступа. Он предоставляет команды Silas. Удалённая отладка Chromium по умолчанию отключена. |

---

<a id="install-ru"></a>

## Скачать и запустить

Выбери файл в **[последнем релизе GitHub](https://github.com/redtied/Silas/releases/latest)** или на [сайте](https://redtied.github.io/Silas/#docs). В таблице прямые ссылки на файлы [релиза v1.0.3](https://github.com/redtied/Silas/releases/tag/v1.0.3) от 30 декабря 2026 года.

| Система | Файл | Установка |
| --- | --- | --- |
| Windows 10/11, x64 | [Silas-1.0.3-win-x64-setup.exe](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-win-x64-setup.exe) | Запусти фирменный установщик под своей учётной записью. |
| macOS, Apple silicon | [Silas-1.0.3-mac-arm64.dmg](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-mac-arm64.dmg) | Открой образ и перетащи Silas в «Программы». |
| macOS, Intel | [Silas-1.0.3-mac-x64.dmg](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-mac-x64.dmg) | Открой образ и перетащи Silas в «Программы». |
| Linux, x64 | [Silas-1.0.3-x86_64.AppImage](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-x86_64.AppImage) или [Silas-1.0.3-linux-amd64.deb](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-linux-amd64.deb) | Разреши запуск AppImage или установи пакет через менеджер пакетов. |

1. При первом запуске **сохрани 16-значный номер Silas** в менеджере паролей. Он даёт доступ к аккаунту. Восстановить номер по почте нельзя. Скрой его на скриншотах.
2. Выбери «Новый профиль», придумай имя и задай цвет.
3. Открой сайт. Создай ещё один профиль и открой в нём тот же сайт, чтобы увидеть, как работают независимые сессии.

<details>
<summary>Особенности установки, обновления и папки с данными</summary>

Для Windows выпущен только фирменный установщик, без портативного пакета. У установщика пока нет подписи издателя. Windows и macOS могут показать предупреждения безопасности. Скачивай файлы с официальной страницы релизов и сверяй SHA-256 файла с опубликованной контрольной суммой.

**macOS:** Перетащи Silas в «Программы». В [инструкции по установке](build/Install.txt) есть команды для проверки образа и диагностики ошибок запуска. В новых DMG этот TXT лежит рядом с приложением. У новой сборки подпись ad-hoc, без Apple Developer ID и нотариализации. Системные ключи доступа требуют будущей подписанной сборки с разрешением Apple для браузеров. Не игнорируй предупреждения о вредоносном ПО или о повреждении файла.

На Linux для сохранения секретов понадобится системное хранилище ключей. В релизе v1.0.3 опубликованы AppImage с современным runtime, файл [Silas-1.0.3-x86_64.AppImage.zsync](https://github.com/redtied/Silas/releases/download/v1.0.3/Silas-1.0.3-x86_64.AppImage.zsync) для обновлений и пакет DEB. Проверка нового релиза в AppImageHub ещё не завершена. Перед обновлением сделай резервную копию профилей.

| Система | Папка данных по умолчанию |
| --- | --- |
| Windows | `%APPDATA%\silas` |
| macOS | `~/Library/Application Support/silas` |
| Linux | `~/.config/silas` |

</details>

---

<a id="pro-ru"></a>

## Silas Pro

**Бесплатно** доступны профили без ограничений по количеству, отдельные прокси, настройки приватности, режимы отпечатка «Приватность» и «Антидетект», блокировка рекламы, сон вкладок, резервные копии, темы и ИИ-агент со своим ключом.

**Pro** добавляет возможности для работы с несколькими профилями одновременно.

| Раздел | Что добавляет Pro |
| --- | --- |
| Менеджер профилей | Объединение в группы, смена прокси, перевод в сон и проверка IP сразу для нескольких профилей. |
| Подключения | Управление конфигурациями WireGuard и подключение VPN к отдельному профилю. |
| Отпечатки | Шаблон страны: язык, часовой пояс и экран задаются одним выбором. |
| Прогрев | Профиль сам обходит обычные сайты в фоне, один раз или по плану на несколько дней, чтобы у нового профиля были история и cookies. Только просмотр: без нажатий, лайков и входа. |
| Импорт профилей | Просмотр поддерживаемых данных при импорте и повторное использование сохранённых настроек. |
| Окна | Синхронизация кликов и прокрутки между выбранными окнами. |
| Разработка | Сохранённые скрипты для страниц и локальный API с доступом по токену. |
| Общение | Claude и ChatGPT в боковой панели, зашифрованные сообщения через ретрансляторы Nostr. |

| Срок | 30 дней | 90 дней | 180 дней | 365 дней |
| --- | ---: | ---: | ---: | ---: |
| Pro | $5 | $13 | $24 | $45 |

Актуальные условия есть в разделе Pro. Когда подписка заканчивается, профили и настройки остаются на компьютере. Для подключений через встроенный WireGuard нужна активная подписка.

**Активация.** Сервер Silas обрабатывает заказ и выдаёт подписанный ключ. Браузер проверяет подпись и срок действия локально. Для проверки уже выданного ключа подключение к серверу активации не требуется.

---

<a id="build-ru"></a>

## Сборка из исходников

Silas написан на TypeScript и Svelte и работает на Electron. Установи Node.js 24 с npm и выполни команды из корня репозитория.

```sh
npm ci
npm run check
npm test
npm start
```

Запуск исходника готовит отдельный Electron с шифрованием cookies, не меняя бинарник зависимости. Перед открытием существующих профилей Silas запросит согласие на переход. Сделай резервную копию и не открывай зашифрованные профили старыми сборками.


Для поддержки WireGuard перед запуском выполни `npm run vendor`. Скрипт проверяет контрольную сумму вспомогательной программы, а если её нет, собирает проверенную версию из зафиксированного коммита с обновлёнными зависимостями и Go 1.27.5. Релизные сборки используют проверенный Linux-сборщик. Устройство проекта и порядок тестирования описаны в [CONTRIBUTING.md](CONTRIBUTING.md#ru).

Команда `npm run build` собирает приложение без запуска. Дополнительные параметры сборки описаны в [`.env.example`](.env.example). Для запуска бесплатной версии они не нужны.

| Команда | Результат |
| --- | --- |
| `npm run dist:win` | Фирменный установщик (Tauri) для Windows x64 в `release/` |
| `npm run dist:win:dir` | Распакованное приложение Windows в `release/win-unpacked/` |
| `npm run dist:mac` | Образы DMG для macOS |
| `npm run dist:linux` | AppImage, .zsync и DEB (на Linux с `zsyncmake` и `readelf`) |

Для фирменного установщика нужны Rust с Windows MSVC toolchain и `npm ci --prefix installer` перед `npm run dist:win`.

---

## Лицензия

Silas распространяется по [лицензии MIT](LICENSE). Код можно изучать, изменять и распространять с сохранением текста лицензии и уведомления об авторских правах.

---

<a id="support-ru"></a>

## Поддержать проект

Если пользуешься Silas, поставь звезду на [GitHub](https://github.com/redtied/Silas). Так другим будет проще найти браузер. Ещё можно [рассказать об ошибке или предложить функцию](https://github.com/redtied/Silas/issues/new/choose), поделиться темой или проверить релиз на своей системе.

Если нашёл уязвимость, [напиши о ней приватно](SECURITY.md#ru).

### Пожертвования

Добровольные пожертвования идут на развитие Silas. Подписка Pro оформляется отдельно.

**Биткоин (BTC) · сеть Bitcoin**

```
bc1qgmrpdl3f3wv5aj664ujja4uh7rf7ef0rc4gkxz
```

**BNB и USDT (BEP-20) · сеть BNB Smart Chain**

```
0xd111C159bF6c0cAD6C5E26205Ff2c71731ff3d2e
```

Перед отправкой проверь, что выбрана указанная сеть.

[Лицензия MIT](LICENSE) · [К началу русской версии](#ru) · [English](#en)
