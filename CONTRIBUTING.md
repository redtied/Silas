# Contributing to Silas

[Русский](#ru) · [Issue forms](https://github.com/redtied/Silas/issues/new/choose) · [Security policy](SECURITY.md)

English and Russian are both welcome. Search [existing issues](https://github.com/redtied/Silas/issues) first. If you can reproduce a bug, a short sequence of steps and the Silas version are more useful than a full log. For a feature request, describe the task you want to complete and where you get stuck.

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

`npm start` builds and launches the app. Use a separate OS account or a VM for work that could affect saved profiles. For VPN testing, run `npm run vendor` to fetch the helper for your platform. A basic development build works without a private key or a payment service.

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
- Add a regression test in `tests/*.test.ts` where practical. Update both locale files for new interface text.
- For profile changes, test with two disposable profiles and check what survives a restart. Preserve existing settings when new fields are absent.
- Run `npm run check` and `npm test`. For changes under `worker/`, also run `npm ci` and `npm run typecheck` inside that directory.
- Review your diff for local paths, private data, generated files and unrelated lockfile changes. Open the PR against `main`.

<a id="ru"></a>

## Как помочь проекту

Можно писать по-русски или по-английски. Сначала поищите похожую тему в [Issues](https://github.com/redtied/Silas/issues). Для ошибки укажите версию Silas и шаги воспроизведения. Для предложения опишите задачу и где именно возникла трудность. О возможной уязвимости сообщите [приватно](SECURITY.md#ru).

Создайте форк, клонируйте его и выполните команды из раздела [Run locally](#run-locally) с Node.js 24. Команда `npm start` запускает браузер. Если изменения могут затронуть профили, используйте отдельного пользователя ОС или виртуальную машину. Для проверки VPN загрузите вспомогательную программу командой `npm run vendor`.

В одном PR решайте одну задачу. Опишите изменения, проверки и платформу. По возможности добавьте тест. Для новых строк интерфейса обновите оба перевода в `src/shared/locales`. Изменения профилей проверьте на двух тестовых профилях и после перезапуска.

Перед отправкой в `main` выполните `npm run check` и `npm test`. При изменениях в `worker/` дополнительно выполните там `npm ci` и `npm run typecheck`. Проверьте, что в коммитах и на скриншотах нет номера Silas, cookies, ключей, личных адресов и содержимого профилей.
