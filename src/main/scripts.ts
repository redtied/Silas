// Automation scenarios (Pro): the user's own pieces of JS that they run in a profile page with one button.
//
// WHY. The routine of multi-account work is "press the same three buttons on forty accounts". A scenario saves the user from
// repetition without turning the browser into a bot: it runs in the CURRENT page on an explicit press, not by itself.
//
// WHAT IS DELIBERATELY NOT HERE:
//   - schedules and autostart. A script that starts by itself is already a bot, and the first thing it does is drag the profile into a
//     ban: sites catch not a "script" but inhuman regularity. Run by hand only;
//   - access to Node and to our data. A scenario is ordinary JS IN THE PAGE: it has exactly that page's rights, no
//     files, no profiles, no secrets. So it cannot be used to pull passwords out of the browser.
//
// THE HONEST WARNING that hangs on screen: someone else's scenario is someone else's code in your page with your account
// sign-in. It must not be pasted without reading. We check nothing for the user and cannot.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

export interface Script { nameText: string; code: string; edited: number }

const MAX = 50
const MAX_CODE = 20000
const NAME_OK = /^[A-Za-zА-Яа-яЁё0-9 _.-]{1,40}$/

export class Scripts {
  private file = join(app.getPath('userData'), 'scripts.json')
  // The file an older version wrote (a transliterated name): read once if the new one does not exist yet, the next save writes scripts.json.
  private legacyFile = join(app.getPath('userData'), 'skripty.json')
  private list: Script[] = []

  constructor() {
    // In plain text deliberately: this is the user's own code, they write and read it, and there must be no secrets in it
    // (the screen says so). There is no point encrypting what the user must see with their own eyes.
    try {
      const source = existsSync(this.file) ? this.file : this.legacyFile
      if (existsSync(source)) {
        const j: unknown = renameLegacyKeys(JSON.parse(readFileSync(source, 'utf8')))
        if (Array.isArray(j)) this.list = j.filter((ss): ss is Script => !!ss && typeof ss.nameText === 'string' && typeof ss.code === 'string').slice(0, MAX)
      }
    } catch { console.error('[scenarios] scripts.json was not read: starting with an empty list') }
  }

  all(): Script[] { return this.list.map((ss) => ({ ...ss })) }
  find(nameText: string): Script | undefined { return this.list.find((ss) => ss.nameText === nameText) }

  write(nameText: unknown, code: unknown): { ok: true } | { error: string } {
    const ii = String(nameText ?? '').trim()
    if (!NAME_OK.test(ii)) return { error: tr('m.scripts.nameUp40LettersDigits') }
    const kk = String(code ?? '')
    if (!kk.trim()) return { error: tr('m.scripts.emptyScript') }
    if (kk.length > MAX_CODE) return { error: tr('m.scripts.scriptOverCharactersBetterKeep', { MAX_CODE: String(MAX_CODE) }) }
    const previous = this.list.find((ss) => ss.nameText === ii)
    if (previous) { previous.code = kk; previous.edited = Date.now() }
    else {
      if (this.list.length >= MAX) return { error: tr('m.scripts.donTStoreMoreThan', { MAX: String(MAX) }) }
      this.list.push({ nameText: ii, code: kk, edited: Date.now() })
    }
    this.save()
    return { ok: true }
  }

  remove(nameText: unknown): void {
    const was = this.list.length
    this.list = this.list.filter((ss) => ss.nameText !== String(nameText ?? ''))
    if (this.list.length !== was) this.save()
  }

  private save(): void {
    try { writeFileSync(this.file, JSON.stringify(this.list, null, 2)) } catch { console.error('[scenarios] were not written to disk') }
  }
}

/**
 * Running a scenario in a page. We wrap it in an async function: the user writes ordinary code with await, and we need a single
 * expression. The result is converted to a string: what goes to the page (and the API) is an answer, not a live object from a foreign context.
 */
export async function executeScript(wc: Electron.WebContents, code: string): Promise<{ ok: true; reply: string } | { error: string }> {
  if (wc.isDestroyed()) return { error: tr('m.scripts.pageClosed') }
  const url = wc.getURL()
  // We do not touch our own pages with scenarios: they have our bridge, and foreign code in them is a hole, not a convenience
  if (!/^https?:/i.test(url)) return { error: tr('m.scripts.scriptRunsOnlyRegularWebsite') }
  try {
    const rr = await wc.executeJavaScript(`(async () => { ${code}\n })().then((r) => (r === undefined ? 'done' : String(r)), (e) => 'error: ' + (e && e.message ? e.message : e))`, true)
    return { ok: true, reply: String(rr ?? '').slice(0, 2000) }
  } catch (e) {
    return { error: (e instanceof Error ? e.message : tr('m.scripts.scriptDidNotRun')).slice(0, 300) }
  }
}
