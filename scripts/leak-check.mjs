// A pre-publication check: whether anything extra has leaked out.
//
// It looks at EXACTLY WHAT goes into the public repository (the branch's file list) and looks for three things:
//   1. traces of what and who wrote it: in an open project there must be none;
//   2. personal: names, paths like C:\Users\<name>, email addresses;
//   3. secrets: keys, tokens, wallet addresses, passes.
// Mentions of Claude and GPT as SITES (the AI panel: claude.ai, chatgpt.com, button captions) are a browser feature,
// not a trace, so they are in the whitelist and only in the files where the panel lives.
//
// Run: node scripts/leak-check.mjs [branch]   (by default the current tree)
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'

const GIT = 'C:\\Program Files\\Git\\cmd\\git.exe'
const branch = process.argv[2] ?? ''

// Files where the service name is part of THE FEATURE ITSELF (the AI panel: the user signs in to claude.ai and chatgpt.com with their own
// login). This is not a tool's trace but a browser capability, and hiding it is pointless.
// Also here: these two scripts themselves and .gitignore: in them the names stand in the check rules and in the exclusion list,
// i.e. exactly so that there are no traces. Complaining about our own check is noise that people learn to skip.
// The README describes the AI panel as a product capability: this is not a tool's trace but what it is installed for.
// Checked by eye on 2026-11-28: all four mentions there are a description of the feature.
// The AI agent (main/agent.ts) names model providers (the user brings their own key), the header buttons open the AI panel, and shared/legacy-keys.ts is a generated
// table of old saved names: provider names there are data and product features, not a trace of how the code was written.
const AI_PANEL = /(ai-panel\.ts|startpage\/(ai|agent)\.(js|html|css)|sections-pro-features\.js|locales\/(ru|en)\.json|Menu\.svelte|App\.svelte|shared\/(ipc|legacy-keys)\.ts|main\/(settings|agent)\.ts|preload\/(page|ui)\.ts|design\/|README(\.[a-z]+)?\.md$|scripts\/(leak-check|publish-branch)\.mjs|^\.gitignore$)/

/**
 * Remove from the line the STANDARD mentions of services before looking for traces: a service identifier in code ('claude',
 * 'gpt') and dictionary keys (hdr.claude, ai.gpt) are the AI panel, not a sign of what the code was written with. We do not put whole files
 * into the whitelist: then a real trace could be hidden in them.
 */
const withoutStandard = (ss) => ss
  .replace(/['"`](claude|gpt)['"`]/gi, "''")
  .replace(/\b(hdr|ai|ai2|pro)\.(claude|gpt)[\w.]*/gi, '')
  .replace(/claude\.ai|chatgpt\.com/gi, '')

// Addresses for supporting the project: the owner published them himself, they must lie in the README in plain sight.
// Everything NOT from this list still counts as a wallet leak.
const SUPPORT_ADDRESSES = ['bc1qgmrpdl3f3wv5aj664ujja4uh7rf7ef0rc4gkxz', '0xd111C159bF6c0cAD6C5E26205Ff2c71731ff3d2e']

const RULES_UPPER = [
  // GOTCHA found 2026-11-28: \b in JS counts only Latin as a "word", so \bclaude-in-Russian and \bsonnet-in-Russian never matched:
  // the check skipped Russian traces from day one. For Cyrillic you need lookbehind and lookahead with \p{L}
  // and the u flag. Verified by a separate test bench: "// ask Claude" (in Russian) is now caught, 'claude' in code is not.
  { nameText: 'tool trace', re: /\bclaude\b|\bsonnet\b|\banthropic\b|\bopenai\b|\bchatgpt\b|(?<!\p{L})(клод|соннет|сонет|гпт)(?!\p{L})/iu, white: AI_PANEL },
  { nameText: 'personal name', re: /(?<!\p{L})вас(я|и|е|ю|ей)(?!\p{L})/iu, white: null },
  { nameText: 'path with a user name', re: /[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}[A-Za-z0-9_.-]+/i, white: null },
  { nameText: 'email', re: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i, white: /\.md$|package(-lock)?\.json|LICENSE|^tests\// },
  // An environment variable name is not a secret; we look for the VALUE: a long string after the equals sign or a key body
  { nameText: 'looks like a secret', re: /((PRIVKEY|ISSUE_TOKEN|RL_SALT|API_KEY)\s*[=:]\s*['"]?[A-Za-z0-9+/=_-]{16,})|BEGIN [A-Z ]*PRIVATE KEY/, white: /leak-check/ },
  // In coins.ts these are token CONTRACT addresses: public by definition; in package-lock these are package hashes
  { nameText: 'wallet address', re: /\b(T[A-Za-z0-9]{33}|0x[a-fA-F0-9]{40}|bc1[a-z0-9]{25,})\b/, white: /coins\.ts|package-lock\.json|leak-check/ },
]

// The file list: from the variable ONLY (that is how the public branch builder passes it: the tree is not yet committed there),
// otherwise from the given branch, otherwise from the working tree
const files = (process.env.ONLY
  ? process.env.ONLY.split('\n')
  : execFileSync(GIT, branch ? ['ls-tree', '-r', '--name-only', branch] : ['ls-files'], { encoding: 'utf8' }).split('\n')
).map((ss) => ss.trim()).filter(Boolean)
  // The working tree has what NEVER goes into publication (design/, CLAUDE.md, .claude/, .env): see the list
  // NOT_ALLOWED in scripts/publish-branch.mjs. Checking them is pointless: my notes for the owner with email and
  // path examples are not a trace in the product but noise that makes the real finding get lost.
  // When the check runs on the public branch or on the list ONLY, the filter is not needed: those files are not there anyway.
  .filter((ff) => process.env.ONLY || branch || !/^(design\/|\.claude\/|CLAUDE\.md$|\.env$)/i.test(ff))

const findings = []
for (const ff of files) {
  if (!existsSync(ff)) continue
  let text = ''
  try { text = readFileSync(ff, 'utf8') } catch { continue } // we skip binary
  if (text.includes('\u0000')) continue
  const lines = text.split('\n')
  for (const pp of RULES_UPPER) {
    if (pp.white && pp.white.test(ff)) continue
    lines.forEach((ss, i) => {
      // We look for traces in the line WITHOUT standard service mentions, and wallet addresses without those published on purpose
      let checkingNow = pp.nameText === 'tool trace' ? withoutStandard(ss) : ss
      if (pp.nameText === 'wallet address') for (const aa of SUPPORT_ADDRESSES) checkingNow = checkingNow.split(aa).join('')
      if (pp.re.test(checkingNow)) findings.push({ ff, line: i + 1, rule: pp.nameText, text: ss.trim().slice(0, 110) })
    })
  }
}

console.log(`files checked: ${files.length}${branch ? ` (branch ${branch})` : ''}`)
if (!findings.length) { console.log('clean: no traces, no personal data, no secrets'); process.exit(0) }
for (const nn of findings.slice(0, 40)) console.log(`  ${nn.rule}: ${nn.ff}:${nn.line}  ${nn.text}`)
if (findings.length > 40) console.log(`  ...and ${findings.length - 40}`)
console.log(`\nFOUND: ${findings.length} - it must not be published in this form`)
process.exit(1)
