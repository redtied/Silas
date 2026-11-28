// Язык под страну прокси. Это одна из самых заметных нестыковок антидетекта: IP в Германии, а браузер просит страницы
// на русском — расхождение видно БЕЗ всякого JS, прямо в заголовке Accept-Language каждого запроса.
//
// Один список на профиль уходит сразу в оба места: в navigator.languages (через подмену в preload) и в Accept-Language
// (через ses.setUserAgent в tabs.ts). Поэтому синхронизировать их между собой не нужно — они и так из одного места.
//
// ПОЧЕМУ ДВЕ КАРТЫ, А НЕ ОДНА:
//  • ЯЗЫКИ_СТРАНЫ — что МЫ ПОДСТАВЛЯЕМ: главный язык страны с регионом плюс английский хвостом, ровно как выглядит
//    настоящий браузер в этой стране (в Германии это «de-DE,de,en-US,en», а не один «de»);
//  • ДОПУСТИМЫЕ_ЯЗЫКИ — что мы СЧИТАЕМ НОРМАЛЬНЫМ, когда язык выбран руками (сверка в consistency.ts). Здесь английского
//    почти нигде нет: «en-US» на российском IP — это как раз то расхождение, о котором надо предупредить, а если бы мы
//    выводили допустимое из первой карты, английский стал бы законным везде и проверка перестала бы работать.
// Страны, которых в карте нет, мы не судим и язык по ним не подставляем: выдумывать данные хуже, чем их не иметь.

export const ЯЗЫКИ_СТРАНЫ: Record<string, string[]> = {
  RU: ['ru-RU', 'ru', 'en-US', 'en'],
  BY: ['ru-RU', 'ru', 'be-BY', 'en-US', 'en'],
  UA: ['uk-UA', 'uk', 'ru', 'en-US', 'en'],
  KZ: ['ru-RU', 'ru', 'kk-KZ', 'en-US', 'en'],
  DE: ['de-DE', 'de', 'en-US', 'en'],
  AT: ['de-AT', 'de', 'en-US', 'en'],
  CH: ['de-CH', 'de', 'fr-CH', 'en-US', 'en'],
  FR: ['fr-FR', 'fr', 'en-US', 'en'],
  ES: ['es-ES', 'es', 'en-US', 'en'],
  IT: ['it-IT', 'it', 'en-US', 'en'],
  PL: ['pl-PL', 'pl', 'en-US', 'en'],
  CZ: ['cs-CZ', 'cs', 'en-US', 'en'],
  NL: ['nl-NL', 'nl', 'en-US', 'en'],
  TR: ['tr-TR', 'tr', 'en-US', 'en'],
  PT: ['pt-PT', 'pt', 'en-US', 'en'],
  BR: ['pt-BR', 'pt', 'en-US', 'en'],
  JP: ['ja-JP', 'ja', 'en-US', 'en'],
  GB: ['en-GB', 'en-US', 'en'],
  US: ['en-US', 'en'],
  CA: ['en-CA', 'en', 'fr-CA', 'fr'],
  AU: ['en-AU', 'en-US', 'en'],
  IE: ['en-IE', 'en-GB', 'en'],
  SE: ['sv-SE', 'sv', 'en-US', 'en'],
  NO: ['nb-NO', 'nb', 'no', 'en-US', 'en'],
  FI: ['fi-FI', 'fi', 'en-US', 'en'],
  DK: ['da-DK', 'da', 'en-US', 'en'],
  RO: ['ro-RO', 'ro', 'en-US', 'en'],
  BG: ['bg-BG', 'bg', 'en-US', 'en'],
  GR: ['el-GR', 'el', 'en-US', 'en'],
  HU: ['hu-HU', 'hu', 'en-US', 'en'],
  AE: ['ar-AE', 'ar', 'en-US', 'en'],
  IN: ['en-IN', 'en', 'hi-IN', 'hi'],
  MX: ['es-MX', 'es', 'en-US', 'en'],
  AR: ['es-AR', 'es', 'en-US', 'en'],
  GE: ['ka-GE', 'ka', 'ru', 'en-US', 'en'],
  AM: ['hy-AM', 'hy', 'ru', 'en-US', 'en'],
  SG: ['en-SG', 'en', 'zh-CN', 'zh'],
  TH: ['th-TH', 'th', 'en-US', 'en'],
  VN: ['vi-VN', 'vi', 'en-US', 'en'],
}

/** Какие ГЛАВНЫЕ языки правдоподобны у человека в этой стране (для сверки, а не для подстановки). */
export const ДОПУСТИМЫЕ_ЯЗЫКИ: Record<string, string[]> = {
  RU: ['ru'], BY: ['ru', 'be'], UA: ['uk', 'ru'], KZ: ['ru', 'kk'], DE: ['de'], AT: ['de'], CH: ['de', 'fr', 'it'],
  FR: ['fr'], ES: ['es'], IT: ['it'], PL: ['pl'], CZ: ['cs'], NL: ['nl', 'en'], TR: ['tr'], PT: ['pt'], BR: ['pt'],
  JP: ['ja'], GB: ['en'], US: ['en'], CA: ['en', 'fr'], AU: ['en'], IE: ['en'], SE: ['sv', 'en'], NO: ['nb', 'no', 'en'],
  FI: ['fi', 'en'], DK: ['da', 'en'], RO: ['ro'], BG: ['bg'], GR: ['el'], HU: ['hu'], AE: ['ar', 'en'], IN: ['en', 'hi'],
  MX: ['es'], AR: ['es'], GE: ['ka', 'ru'], AM: ['hy', 'ru'], SG: ['en', 'zh'], TH: ['th', 'en'], VN: ['vi', 'en'],
}

/** Список языков для страны прокси. undefined — страны нет в карте, подставлять нечего. */
export function языкиПоСтране(код: string | undefined): string[] | undefined {
  if (!код) return undefined
  const с = ЯЗЫКИ_СТРАНЫ[код.toUpperCase()]
  return с ? [...с] : undefined
}
