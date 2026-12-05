// Search engines. The chosen one lies in settings.json (the engine field), default is Google (decided 2026-11-13).
// The search engine address lives ONLY here: the start page does not parse the string, it passes it to main (the search bridge).
import type { SearchEngine } from './ipc'

export const SEARCH_ENGINES: Record<SearchEngine, { nameText: string; url: string }> = {
  google: { nameText: 'Google', url: 'https://www.google.com/search?q=' },
  duckduckgo: { nameText: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  startpage: { nameText: 'Startpage', url: 'https://www.startpage.com/do/search?q=' },
}
export const DEFAULT_SEARCH: SearchEngine = 'google'