<a id="en"></a>

<div align="center">

<img src="build/icon.png" width="82" alt="">

# Silas

**One browser, separate profiles for work and personal browsing.**

[Download Silas](https://github.com/redtied/Silas/releases/latest) · [Русский](#ru) · [Themes](themes/README.md) · [Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)

<img src="docs/themes/steel.jpg" width="860" alt="Silas profile picker on the new tab page in the Steel theme">

</div>

Silas is an open-source desktop browser for Windows, macOS and Linux, built with Electron and Svelte. You can keep two accounts on the same site signed in side by side. Each profile has its own cookies, site storage, cache and network settings. You can save as many profiles as you need for free.

## Install

Choose an asset from the [latest release](https://github.com/redtied/Silas/releases/latest). The version in the filename may differ from the release tag. The packages are currently unsigned. Check the source of the download before installing.

| Platform | Download | Installation |
| --- | --- | --- |
| Windows 10/11, x64 | `silas-setup.exe` | Run the installer for your Windows account. |
| macOS, Apple silicon or Intel | `arm64.dmg` or `x64.dmg` | Choose the matching chip and drag Silas to Applications. |
| Linux, x64 | `.AppImage` or `.deb` | Make the AppImage executable or install the Debian package with your package manager. |

**Keep your 16-digit Silas number private.** Save it in a password manager when you first open the browser. It grants access to your account and cannot be recovered by email. Hide it in screenshots.

## Working with profiles

1. Create a profile for work. Give it a name and a colour so you can recognise it in the toolbar.
2. Open a site and sign in. Create a second profile and open the same site. The second profile starts with an empty session.
3. Assign frequently used sites to a profile. Group related profiles in the manager and put idle tabs to sleep to free memory.

| Feature | What you can do |
| --- | --- |
| Connections | Configure HTTP or SOCKS5 proxies per profile. Pro also supports your own WireGuard configurations. |
| Site controls | Block ads and trackers, add exceptions for individual domains and adjust privacy settings. |
| Appearance | Import a [theme](themes/README.md), choose a background and arrange toolbar controls. |
| Extensions | Load unpacked extensions. Electron supports a subset of Chrome extension APIs. |
| Pro | Manage profiles in bulk, synchronise windows and use the built-in chat panels. See the Pro screen for current terms. |

<details>
<summary>Preview the Galaxy, Terminal and Brig themes</summary>

| Galaxy | Terminal | The Brig |
| --- | --- | --- |
| ![Galaxy](docs/themes/galaxy.jpg) | ![Terminal](docs/themes/terminal.jpg) | ![The Brig](docs/themes/brig.jpg) |

</details>

## Privacy boundaries

- **On this computer.** Each profile uses a separate Electron session. Silas uses the operating system's secure storage for saved secrets. The profile directory as a whole is not encrypted by Silas. Protect backups like the original data.
- **On websites.** Sites can still recognise accounts, IP addresses, device characteristics and network behaviour. Profile separation and fingerprint settings cannot guarantee anonymity. WebRTC restrictions may affect voice and video calls.
- **External services.** Translating a page sends text to the configured translation provider. AI requests can include page content. Check the provider before using either feature on sensitive pages. A VPN requires a configuration from your own provider.

## Development

Use Node.js 24 and npm. From a checkout of this repository, run the following commands.

```sh
npm ci
npm run check
npm test
npm start
```

For VPN development, run `npm run vendor` before starting Silas. See [Contributing](CONTRIBUTING.md) for the source layout and test instructions.

[Report a bug or suggest a feature](https://github.com/redtied/Silas/issues/new/choose) · [Report a vulnerability privately](SECURITY.md) · [MIT licence](LICENSE)

---

<a id="ru"></a>

## Silas по-русски

[Скачать Silas](https://github.com/redtied/Silas/releases/latest) · [English](#en) · [Темы](themes/README.md) · [Участие в разработке](CONTRIBUTING.md#ru) · [Безопасность](SECURITY.md#ru)

Silas — браузер с открытым исходным кодом для Windows, macOS и Linux. В нём можно одновременно работать с двумя аккаунтами одного сайта. У каждого профиля свои cookies, хранилище сайтов, кеш и настройки подключения. Создавать профили можно бесплатно, без ограничения по количеству.

### Установка

Выберите файл в [последнем релизе](https://github.com/redtied/Silas/releases/latest). Версия в имени файла может отличаться от тега релиза. У сборок пока нет цифровой подписи. Перед установкой проверьте источник загрузки.

| Система | Файл | Как установить |
| --- | --- | --- |
| Windows 10/11, x64 | `silas-setup.exe` | Запустите установщик под своей учётной записью. |
| macOS, Apple silicon или Intel | `arm64.dmg` или `x64.dmg` | Выберите файл для своего процессора и перетащите Silas в «Программы». |
| Linux, x64 | `.AppImage` или `.deb` | Разрешите запуск AppImage или установите пакет через менеджер пакетов. |

**Сохраните 16-значный номер Silas в менеджере паролей.** Он даёт доступ к аккаунту. Восстановить номер по электронной почте нельзя. Скройте его перед публикацией скриншотов.

### Первые два профиля

1. Создайте рабочий профиль, задайте имя и цвет. По ним вы узнаете профиль на верхней панели.
2. Войдите на сайт. Создайте личный профиль и откройте тот же сайт. В новом профиле можно войти в другой аккаунт.
3. Закрепите часто посещаемые сайты за нужными профилями. В менеджере можно объединить профили в группы, а неактивные вкладки отправить в сон, чтобы освободить память.

| Возможность | Как использовать |
| --- | --- |
| Сеть | Настройте HTTP- или SOCKS5-прокси для каждого профиля. В Pro можно подключить собственную конфигурацию WireGuard. |
| Сайты | Включите блокировку рекламы и трекеров, добавьте исключения для отдельных доменов и настройте приватность. |
| Оформление | Импортируйте [тему](themes/README.md), выберите фон и расположение кнопок. |
| Расширения | Загрузите распакованное расширение. Electron поддерживает часть API расширений Chrome. |
| Pro | Управляйте несколькими профилями сразу, синхронизируйте окна и открывайте чаты в боковой панели. Актуальные условия есть в разделе Pro. |

### Границы приватности

- **На компьютере.** Профили используют отдельные сессии Electron. Silas хранит секреты с помощью системного хранилища. Папка профиля целиком не зашифрована. Берегите резервные копии так же, как исходные данные.
- **На сайтах.** Сайт может распознать аккаунт, IP-адрес, характеристики устройства и особенности сетевого соединения. Разделение профилей и настройки отпечатка не гарантируют анонимности. Ограничения WebRTC могут мешать звонкам.
- **Во внешних сервисах.** При переводе страницы её текст отправляется выбранному сервису. Запросы к ИИ могут содержать данные со страницы. Перед работой с личными данными проверьте, какой сервис выбран. Для VPN нужна конфигурация вашего провайдера.

### Разработка

Для запуска из исходников нужны Node.js 24 и npm. Выполните [команды запуска](#development) из корня проекта. Для работы с VPN сначала выполните `npm run vendor`. Как подготовить изменения и запустить проверки, описано в [CONTRIBUTING.md](CONTRIBUTING.md#ru).

[Сообщить об ошибке или предложить функцию](https://github.com/redtied/Silas/issues/new/choose) · [Приватный отчёт об уязвимости](SECURITY.md#ru) · [Лицензия MIT](LICENSE)

<details>
<summary>Support the project / Поддержать проект</summary>

Voluntary donations are separate from Pro. Добровольные пожертвования не связаны с подпиской Pro.

| Network / Сеть | Address / Адрес |
| --- | --- |
| Bitcoin (BTC) | `bc1qgmrpdl3f3wv5aj664ujja4uh7rf7ef0rc4gkxz` |
| BNB Smart Chain (BNB, USDT BEP-20) | `0xd111C159bF6c0cAD6C5E26205Ff2c71731ff3d2e` |

</details>
