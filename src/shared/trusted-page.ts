/** The app supplies this exact file URL root, never derives trust from an arbitrary path suffix. */
export const START_PAGES = [
  'index.html', 'settings.html', 'profile.html', 'welcome.html', 'manager.html',
  'choose.html', 'ai.html', 'ext.html', 'chat.html', 'wallet.html', 'autofill.html',
  'address-tips.html', 'agent.html', 'check.html', 'error.html',
] as const

export function isTrustedFilePage(candidate: string, root: string, pages: readonly string[]): boolean {
  try {
    const base = new URL(root)
    const page = new URL(candidate)
    if (base.protocol !== 'file:' || page.protocol !== 'file:' || base.hostname || page.hostname || !base.pathname.endsWith('/')) return false
    page.search = ''
    page.hash = ''
    return pages.some(name => page.href === new URL(name, base).href)
  } catch { return false }
}
