<a id="en"></a>

# Theme gallery

[Русский](#ru) · [Silas](../README.md#en)

Silas themes are JSON files. You can edit the colours, layout and background in the browser or a text editor.

## How to install a theme

1. Download one of the `.json` files in this folder.
2. Open **Settings → Appearance → Import theme** and select the file.
3. Find the theme alongside the built-in options. Open it to edit the settings and preview changes.

## Theme files

| Field | Purpose |
| --- | --- |
| `name`, `author`, `version` | Theme name, creator and version |
| `tokens` | Colours for backgrounds, panels, text, controls and profile labels (`p1` through `p6`) |
| `params` | Corner radius, borders, typography and transparency |
| `motif` | Background style, such as `signs`, `galaxy` or `rain` |
| `settingsMotif` | Settings specific to that style, such as density, speed or brightness |

For a working example, compare the `settingsMotif` values in Ash and Depth. The [theme definitions](../src/shared/theme.ts) list the supported fields and value ranges. Silas validates the file on import.

## Available themes

| File | Appearance |
| --- | --- |
| [acid.json](acid.json) | Black background, violet accents and a field of symbols |
| [ash.json](ash.json) | Stone grey, orange accents and gentle rain |
| [depth.json](depth.json) | Deep blue, a cyan glow and a sparse galaxy |

## Contribute a theme

Customise a theme in **Appearance**, then export it as JSON. Include your preferred credit in the `author` field and [open a pull request](../CONTRIBUTING.md#en) with your file in `themes/`.

The gallery accepts JSON themes only. Packages containing images or videos (`.silastheme`) need separate media review and storage.

---

<a id="ru"></a>

# Галерея тем

[English](#en) · [Silas](../README.md#ru)

Темы Silas хранятся в файлах JSON. Цвета, оформление и фон можно менять в браузере или текстовом редакторе.

## Как установить тему

1. Скачайте один из файлов `.json` из этой папки.
2. Откройте **Настройки → Внешний вид → Импорт темы** и выберите файл.
3. Новая тема появится в списке рядом со встроенными. Откройте её, чтобы изменить настройки и сразу увидеть результат.

## Как устроен файл темы

| Поле | Назначение |
| --- | --- |
| `name`, `author`, `version` | Название темы, автор и версия |
| `tokens` | Цвета фона, панелей, текста, кнопок и меток профилей (от `p1` до `p6`) |
| `params` | Радиус скругления, границы элементов, оформление текста и прозрачность |
| `motif` | Стиль фона, например `signs`, `galaxy` или `rain` |
| `settingsMotif` | Параметры выбранного фона, например плотность, скорость или яркость |

Чтобы увидеть разницу на примере, сравните значения `settingsMotif` в темах Ash и Depth. Поддерживаемые поля и диапазоны значений перечислены в [описании формата темы](../src/shared/theme.ts). При импорте Silas проверяет файл.

## Доступные темы

| Файл | Оформление |
| --- | --- |
| [acid.json](acid.json) | Чёрный фон, фиолетовые акценты и поле символов |
| [ash.json](ash.json) | Каменно-серый фон, оранжевые акценты и лёгкий дождь |
| [depth.json](depth.json) | Глубокий синий фон, голубое свечение и галактика с редкими звёздами |

## Как предложить свою тему

Настройте тему в разделе **«Внешний вид»** и экспортируйте её в JSON. В поле `author` укажите имя или псевдоним, под которым хотите опубликовать тему. Добавьте файл в папку `themes/` и [откройте pull request](../CONTRIBUTING.md#ru).

В галерею принимаются только темы в формате JSON. Для пакетов с изображениями или видео (`.silastheme`) нужны отдельная проверка и хранение медиафайлов.
