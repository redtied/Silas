<a id="en"></a>

# Contributing to Silas

[Русский](#ru) · [Issue forms](https://github.com/redtied/Silas/issues/new/choose) · [Security policy](SECURITY.md)

English and Russian are both welcome. Search [existing issues](https://github.com/redtied/Silas/issues?q=is%3Aissue) first. If you can reproduce a bug, include the Silas version and a short sequence of steps. This is usually enough to begin investigating. For a feature request, describe the task you want to complete and where you get stuck.

**Report possible vulnerabilities [privately](SECURITY.md).** Keep account numbers, profile exports, cookies, keys and private URLs out of issues, commits and screenshots.

## Run locally

Fork the repository and clone your fork. Use Node.js 24 and npm from the repository root.

```sh
git switch -c fix/short-description
npm ci
npm run check
npm test
npm start
```

`npm start` builds and launches the app. Use a separate OS account or a VM for work that could affect saved profiles. For VPN testing, run `npm run vendor` to verify or build the pinned dependency-patched helper with Go 1.27.5. `npm run vendor -- --verify-only` checks binaries without rebuilding. The Linux release job cross-builds all four targets, verifies their SHA-256 digests and keeps the original upstream license. If a local build differs, use the verified Linux build rather than changing the digest. A basic development build works without a private key or a payment service.

## Where to start

| Directory | Responsibility |
| --- | --- |
| `src/main` | Windows, tabs, profile sessions, network and IPC handlers |
| `src/preload` | Interfaces between Electron and page contexts |
| `src/renderer`, `src/startpage` | Browser controls, new tab and settings |
| `src/shared` | Shared types and English and Russian strings |
| `tests` | Unit tests and the Electron stub |
| `worker` | Separate service with its own package and lockfile |

## Open a pull request

- Keep the change focused. Explain the problem, how you tested it and which platforms you used.
- Add a regression test in `tests/*.test.ts` where practical. Update both locale files in `src/shared/locales` for new interface text.
- For profile changes, test with two temporary test profiles that persist across restarts and check what survives a restart. Preserve existing settings when new fields are absent.
- Run `npm run check` and `npm test`. For changes under `worker/`, also run `npm ci` and `npm run typecheck` inside that directory.
- Review your diff for local paths, private data, generated files and unrelated lockfile changes. Open the PR against `main`.

---

<a id="ru"></a>

# Как помочь проекту Silas

[English](#en) · [Сообщить об ошибке или предложить функцию](https://github.com/redtied/Silas/issues/new/choose) · [Безопасность](SECURITY.md#ru)

Можно писать на русском или английском языке. Сначала поищите похожую тему в [открытых и закрытых заявках](https://github.com/redtied/Silas/issues?q=is%3Aissue). Если вы нашли ошибку, укажите версию Silas и шаги, которые приводят к сбою. Обычно этого достаточно для начала проверки. Если хотите предложить функцию, расскажите, какую задачу вы решаете и что сейчас мешает.

**О возможных уязвимостях сообщайте [приватно](SECURITY.md#ru).** Не публикуйте номера Silas, экспортированные профили, cookies, ключи и личные ссылки в заявках, коммитах или на скриншотах.

## Как запустить Silas локально

Создайте форк репозитория и клонируйте его на компьютер. Установите Node.js 24 и npm. Откройте терминал в корневой папке проекта и выполните команды по порядку.

```sh
git switch -c fix/short-description
npm ci
npm run check
npm test
npm start
```

Команда `npm start` собирает и запускает браузер. Если изменения могут затронуть сохранённые профили, используйте отдельную учётную запись операционной системы или виртуальную машину. Для проверки VPN выполните `npm run vendor`: скрипт проверит или соберёт вспомогательную программу с зафиксированными исходниками и исправленными зависимостями на Go 1.27.5. Команда `npm run vendor -- --verify-only` только сверяет контрольные суммы. Все четыре релизных варианта собираются на Linux; при несовпадении суммы используйте проверенный артефакт, не меняйте эталонную сумму. Исходная лицензия сохраняется. Для базовой сборки не нужны приватный ключ и сервис оплаты.

## Где искать нужный код

| Папка | Что в ней находится |
| --- | --- |
| `src/main` | Управление окнами, вкладками, сессиями профилей и сетью, обработчики IPC |
| `src/preload` | Интерфейсы для взаимодействия Electron с кодом веб-страниц |
| `src/renderer`, `src/startpage` | Панель управления браузером, страница новой вкладки и настройки |
| `src/shared` | Общие типы и тексты интерфейса на русском и английском языках |
| `tests` | Модульные тесты и заглушка Electron |
| `worker` | Отдельный сервис со своим списком зависимостей и файлом фиксации версий |

## Как отправить изменения

- Посвятите один pull request (PR) одной задаче. Опишите проблему, способ проверки и платформы, на которых вы проверили изменения.
- По возможности добавьте тест в `tests/*.test.ts`, чтобы ошибка не вернулась. При изменении текста интерфейса обновите оба файла в `src/shared/locales`.
- Если меняете работу профилей, создайте два тестовых профиля. Перезапустите Silas и проверьте, какие данные сохранились. Убедитесь, что старые настройки продолжают работать, даже если в них отсутствуют новые поля.
- Выполните `npm run check` и `npm test`. Если изменили файлы в `worker/`, перейдите в эту папку и дополнительно выполните `npm ci` и `npm run typecheck`.
- Просмотрите изменения перед отправкой. Исключите локальные пути, личные данные, сгенерированные файлы и посторонние изменения версий зависимостей. Откройте PR в ветку `main`.
