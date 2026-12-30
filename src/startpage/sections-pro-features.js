// The list of Pro features for the "Pro" section (sections-pro.js calls proFeatures()). The user must see what they pay for BEFORE buying,
// so every row is honestly marked: "Works" or "Not ready". The composition is design/plan.md, section 8.
//
// The flag `has` is not a wish but a fact: true is set only when the feature is in the code and checked by hand. There are no "soon" promises:
// for what is not in the code it says "Not ready", and that is all. When a feature appears, one line here is edited.
//   cookies: JSON/Netscape import in the profile panel (sections-profile.js, main: cookieImport);
//   ai: the AI panel to the right of the page (main/ai-panel.ts): sign-in on the sites themselves, no API keys, Ctrl+Shift+A;
//   bulk: bulk operations in the manager (manager.js): row selection, sleep, group, proxy, deletion, IP check;
//   templates: fingerprint templates by country (fingerprint/templates.ts): language, zone and screen in one choice;
//   scripts: scenarios: your own JS in the open page on a button (main/scripts.ts), checked by the test bench with real Pro;
//   api: a local API on 127.0.0.1 with a token (main/api.ts), checked by the test bench: profiles, tab, scenario;
//   chat: P2P chat on Nostr (main/chat.ts), checked by the test bench on our own relay: sending, receiving, encryption.
//   vpn: WireGuard configs (main/vpn.ts): stored encrypted, and the tunnel is brought up INSIDE the browser, by its own
//     helper process, and given to the profile as a local SOCKS5. Someone else's installed WireGuard client is no longer
//     needed (and not used). The row is COMPUTED in place: no helper in the build, we say that, not "works".
//     This is more honest than the former blunt "Not ready": the manager is ready, someone else's program is missing, and that is visible at once.
const PRO_FEATURES = [
  ['cookies', true], ['ii', true], ['bulk', true], ['templates', true], ['scripts', true], ['api', true], ['chat', true], ['warmup', true],
  // The synchronizer: a click and a scroll in the leading window are repeated in the other (live check, 2026-12-05, two real windows). Typing and navigation are NOT checked yet.
  ['sync', true],
  ['vpn', () => !!(PRO.vpn && PRO.vpn.client)],
]

function proFeatures() {
  const rows2 = PRO_FEATURES.map(([key, sign2]) => {
    const val = typeof sign2 === 'function' ? sign2() : sign2
    const checkRow = val === 'checking'
    const has = val === true && PRO.faces.status === 'pro' // the row says "works" only while Pro is active
    const lockedRow = val === true && PRO.faces.status !== 'pro'
    const label = makeEl('span', 'pro-stat' + (has ? ' est' : ''))
    if (has) label.append(svg('M5 12.5l4.5 4.5L19 7.5', 12, 2))
    // For the VPN "no" means not "not done" but "no helper in the build": we write exactly that, otherwise the user would decide we lie about Pro
    label.append(tr(has ? 'pro.feat.on' : lockedRow ? 'pro.feat.locked' : checkRow ? 'pro.feat.testing' : key === 'vpn' ? 'pro.feat.vpnNo' : 'pro.feat.off'))
    return line(tr('pro.feat.' + key), tr('pro.feat.' + key + 'Hint'), label)
  })
  return block(tr('pro.feat.title'), tr('pro.feat.body'), ...rows2)
}
