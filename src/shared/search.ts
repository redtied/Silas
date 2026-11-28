// Поисковики. Выбранный лежит в settings.json (поле поисковик), по умолчанию — Google (решено 13.11.2026).
// Адрес поисковика живёт ТОЛЬКО здесь: стартовая страница строку не разбирает, а отдаёт в main (мост искать).
import type { Поисковик } from './ipc'

export const ПОИСКОВИКИ: Record<Поисковик, { имя: string; url: string }> = {
  google: { имя: 'Google', url: 'https://www.google.com/search?q=' },
  duckduckgo: { имя: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  startpage: { имя: 'Startpage', url: 'https://www.startpage.com/do/search?q=' },
}
export const ПОИСК_ПО_УМОЛЧАНИЮ: Поисковик = 'google'