# Theme gallery

Silas themes are data, not code: plain JSON with colors, shape and a background motif. So you can take them from here,
edit them in a text editor and send in your own.

## How to install

1. Download a theme file (`*.json`) from this folder.
2. In the browser: **Settings → Appearance → Import theme** and choose the file.
3. The theme appears in the list next to the built-in ones. You can open and edit it; changes show at once.

## What is inside

| Field | What it is |
| --- | --- |
| `tokens` | colors: background, panels, text, "chrome" (buttons and accents), glow, edge, danger, `p1…p6` (profile mark colors) |
| `params` | shape and typography: corner radius, edge thickness, text size, glass transparency |
| `motif` | the background: `signs` (field of signs), `galaxy`, `rain` (memory dump), `net` (no animation) |
| `motifSettings` | settings of the chosen motif: density, speed, brightness and so on |

The full list of fields and value bounds is in `src/shared/theme.ts`: import checks every field against a whitelist,
and a theme with foreign keys simply will not load. Files written by older versions (with the old key names) are converted on import.

## Themes here

| File | What it is |
| --- | --- |
| [acid.json](acid.json) | "Acid": a black base and one acid-violet accent, field of signs |
| [ash.json](ash.json) | "Ash": grey stone and an orange edge, calm rain in the background |
| [depth.json](depth.json) | "Depth": deep blue, a cyan glow, a sparse galaxy |

## Send in your own

Open a theme in the browser, tune it and export it (**Appearance → Export theme**). Send the file and
we will add it here with your name in the `author` field.

Pictures and video inside a theme (`.silastheme`) are not taken into the gallery: those are other people's files that would have to be checked and stored.
JSON can be read by eye in a minute, which is enough to understand what you are installing.
