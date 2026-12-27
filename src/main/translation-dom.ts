export function translationDom(action: 'collect' | 'apply' | 'restore', token: string, texts?: string[]): string[] | number {
  type Entry = { node: Text; original: string; translated?: string }
  const context = globalThis as typeof globalThis & { translationSnapshot?: { token: string; entries: Entry[] } }
  if (action === 'collect') {
    const entries: Entry[] = []
    if (!document.body) return []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode() && entries.length < 2000) {
      const node = walker.currentNode as Text, parent = node.parentElement
      if (!node.nodeValue?.trim() || !parent || parent.isContentEditable) continue
      if (parent.closest('script,style,noscript,textarea,input,code,pre,svg,canvas,[translate="no"],[hidden]')) continue
      const style = getComputedStyle(parent)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      entries.push({ node, original: node.nodeValue })
    }
    context.translationSnapshot = { token, entries }
    return entries.map((entry) => entry.original)
  }
  const snapshot = context.translationSnapshot
  if (!snapshot || snapshot.token !== token) return 0
  let changed = 0
  for (const [index, entry] of snapshot.entries.entries()) {
    const expected = action === 'restore' ? entry.translated : entry.original
    const replacement = action === 'restore' ? entry.original : texts?.[index]
    if (!entry.node.isConnected || entry.node.nodeValue !== expected || replacement === undefined) continue
    entry.node.nodeValue = replacement
    if (action === 'apply') entry.translated = replacement
    changed++
  }
  if (action === 'restore') delete context.translationSnapshot
  return changed
}
