# Exit IP diagnostic

The diagnostic requests the exit address from `https://api64.ipify.org?format=json` only when explicitly selected. It never writes the observed IP or location to profile settings. It is not proof of the route used by every page or process.

The optional country database is local DB-IP IP to Country Lite, December 2026. It is free for commercial distribution with attribution under CC BY 4.0. The official raw MMDB is 8,412,283 bytes; SHA256 `83d74f5ddede7aa8a842e4025318f5428e06db969593a9210b92c80b17c09c1d`. See [license and source](DB-IP-LICENSE.txt).

Build/package-time inclusion is opt-in. Download the December 2026 MMDB gzip from the official [DB-IP Country Lite page](https://db-ip.com/db/download/ip-to-country-lite), decompress it, then set `SILAS_DBIP_COUNTRY_FILE` to the verified raw file path and run the usual build/package command. Example for bash:

```sh
SILAS_DBIP_COUNTRY_FILE=/path/to/dbip-country-lite-2026-12.mmdb npm run build
```

The default build includes no database, contacts no additional service at startup, and still reports the IP. The location remains unavailable if the optional file is absent, invalid or has no match. The database is never downloaded or refreshed automatically. Monthly updates of the optional asset require verification of the new official checksums, updating the pinned release/hash and testing an updated app build. Keep the included attribution with redistributed data.

City Lite is much larger (119.5 MB raw for December 2026) and is not included or imported in this candidate. City, ISP, timezone and reputation remain unavailable rather than being inferred. Direct DNSBL queries are optional, separate and do not establish clean reputation.

## Диагностика выходного IP

Проверка по явному действию обращается к ipify по HTTPS через выбранный маршрут. Полученный IP и примерная страна не меняют настройки профиля. Это не доказательство маршрута всех запросов браузера.

База DB-IP Country Lite включается только по явному выбору при сборке: скачай официальный архив за декабрь 2026, распакуй, укажи путь к проверенному MMDB через переменную `SILAS_DBIP_COUNTRY_FILE`. Обычная сборка без этой переменной сохраняет проверку IP, но не показывает страну. Автоматических скачиваний или обновлений базы нет. Город, провайдер, часовой пояс и репутация не определяются. Городская база весит 119.5 MB и не включена. Лицензия и ссылка на источник находятся в `DB-IP-LICENSE.txt`.
