// Text about an extension's obstacle lives in one place because three show it: the side panel, the popup at the icon
// and the "Extensions" section in settings. The key comes from extensions.ts as `key` or `key|details`.
import { tr } from '../shared/i18n'

export function barrierWord(barrier: string, nameText: string): string {
  if (!barrier) return ''
  const [key, sub = ''] = barrier.split('|')
  return tr(key, { nameText, what2: sub })
}
