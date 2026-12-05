// The "Sites and profiles" section: the rule "which site in which profile" (main/site-rules.ts). A pinned domain in another profile is not silently opened:
// Silas asks with a plate and does not switch the profile for the user. This is protection from the most expensive mistake of multi-account work.
const SECTION_SITES = {
  header2: tr('rules.title'), under: () => tr('rules.sub'),
  async prepare() { S.rules = await bridge.rulesListCall(); S.profilesListing = (await bridge.profiles()).profiles },
  bodyData() {
    const nameText = (id) => S.profilesListing.find((p) => p.id === id)?.name ?? '—'
    const lines = S.rules.map((rr) => line(rr.domainName, tr('rules.pinned', { name: nameText(rr.profileNumber) }), button(tr('rules.remove'), async () => { await bridge.ruleRemoveCall(rr.domainName); await refresh() }, 'choice')))
    const error = makeEl('div', 'status'); error.style.color = 'var(--danger)'
    const domainName = field('', () => { error.textContent = '' }, { widthPx: 220, placeholder: 'example.com' })
    const choice = dropdown(S.profilesListing.slice(0, 500).map((p) => [String(p.id), p.name]), String(S.profilesListing[0]?.id ?? ''), () => {})
    const add = button(tr('rules.add'), async () => {
      if (!(await bridge.ruleSetCall(domainName.value, +choice.get()))) { error.textContent = tr('rules.bad'); return }
      await refresh()
    }, 'main')
    return [
      block('', tr('rules.hint')),
      block(tr('rules.list'), '', ...(lines.length ? lines : [makeEl('div', 'empty', tr('rules.empty'))])),
      block(tr('rules.addBlock'), tr('rules.addHint'), line(tr('rules.domain'), '', domainName), line(tr('rules.profile'), '', choice.el), error, line('', '', add)),
    ]
  },
}
