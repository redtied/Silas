// Сверка «одна машина в одной стране». Любое расхождение между слоями отпечатка хуже, чем отсутствие подмены,
// поэтому все слои сравниваются в одном месте и результат показывается человеку строками в разделе «Отпечаток».
// Что сверяется: userAgent, заголовки Sec-CH-UA, navigator.userAgentData, navigator.platform, languages,
// Accept-Language, часовой пояс и координаты (страна прокси).
import type { Отпечаток } from '../shared/fingerprint'
import type { Профиль, СводкаСогласованности } from '../shared/ipc'
import { заголовкиCH } from './clienthints'
import type { ТочкаГео } from './geo'
import { ДОПУСТИМЫЕ_ЯЗЫКИ } from './languages'
import { слово } from '../shared/i18n'

type Строка = СводкаСогласованности['строки'][number]

// Страна → языки, которые у человека там правдоподобны. Карта одна на весь отпечаток и живёт в languages.ts, рядом с той,
// по которой язык подставляется: две копии этого списка однажды разошлись бы, и сверка начала бы ругаться на то, что сама же и поставила.

export function свести(п: Профиль, о: Отпечаток, пояс: { tz: string; источник: string } | undefined, системный: string, точка: ТочкаГео | undefined): СводкаСогласованности {
  const с: Строка[] = []
  const ок = (имя: string, значение: string) => с.push({ имя, значение, статус: 'ok' })
  const плохо = (имя: string, значение: string) => с.push({ имя, значение, статус: 'warn' })
  const инфо = (имя: string, значение: string) => с.push({ имя, значение, статус: 'info' })

  // 1. Один Chrome во всех слоях: UA, заголовок CH, JS-бренды
  const мажорUA = /Chrome\/(\d+)/.exec(о.userAgent)?.[1]
  const заг = заголовкиCH(о)
  const брендыJS = о.ch.brands.map((b) => `"${b.brand}";v="${b.version}"`).join(', ')
  const версииСовпали = мажорUA === о.chromeMajor && о.ch.brands.every((b) => b.brand === 'Not.A/Brand' || b.version === о.chromeMajor)
  if (версииСовпали && заг['Sec-CH-UA'] === брендыJS) ок('Chrome', слово('fp.chromeOk', { v: о.chromeMajor }))
  else плохо('Chrome', слово('fp.chromeBad'))

  if (п.clientHints === false) плохо('Client Hints', слово('fp.chBad'))

  // 2. Одна платформа: UA, CH, navigator.platform
  const winUA = /Windows NT/.test(о.userAgent)
  if (winUA && о.ch.platform === 'Windows' && о.ch.navigatorPlatform === 'Win32' && заг['Sec-CH-UA-Platform'] === '"Windows"') ок(слово('fp.platform'), слово('fp.platformOk'))
  else плохо(слово('fp.platform'), слово('fp.platformBad'))

  // 3. Язык: navigator.languages и Accept-Language строятся из одного списка (ses.setUserAgent в tabs.ts)
  const яз = о.languages[0]
  ок(слово('fp.language'), слово('fp.languageOk', { list: о.languages.join(', ') }))

  // 4. Пояс и страна прокси
  const г = п.proxy && п.proxy.tip !== 'net' ? п.proxyGeo : undefined
  const tz = пояс?.tz ?? системный
  if (!п.proxy || п.proxy.tip === 'net') {
    инфо(слово('fp.tzCountry'), слово('fp.tzNoProxy', { tz }))
  } else if (!г) {
    плохо(слово('fp.tzCountry'), слово('fp.tzUnchecked', { tz }))
  } else {
    if (tz === г.tz) ок(слово('fp.tz'), слово('fp.tzOk', { tz, country: г.country }))
    else плохо(слово('fp.tz'), слово('fp.tzBad', { tz, country: г.country, ipTz: г.tz }))
    const ожид = ДОПУСТИМЫЕ_ЯЗЫКИ[г.countryCode]
    if (ожид) {
      if (ожид.includes(яз.split('-')[0])) ок(слово('fp.langCountry'), слово('fp.langCountryOk', { lang: яз, country: г.country }))
      else плохо(слово('fp.langCountry'), слово('fp.langCountryBad', { lang: яз, country: г.country }))
    }
    if (точка) ок(слово('fp.geo'), слово('fp.geoOk', { lat: точка.latitude.toFixed(3), lon: точка.longitude.toFixed(3) }))
    else инфо(слово('fp.geo'), слово('fp.geoNone'))
  }

  // 5. WebRTC
  if (п.skrytWebrtc) ок('WebRTC', слово('fp.rtcHidden'))
  else плохо('WebRTC', слово('fp.rtcVisible'))

  return { ok: !с.some((x) => x.статус === 'warn'), строки: с }
}
