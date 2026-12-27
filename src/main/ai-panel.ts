import { INTERNAL_PAGE_ARG, isTrustedStartURL } from './internal-page'
// Claude and GPT panel to the right of the page. The main decision, and it's the owner's: NO API keys. The user signs in to claude.ai
// or chatgpt.com exactly as in Chrome, with their own login, in the partition of THEIR profile. So:
//   - we don't front tokens or pay for them (on this budget it can't be otherwise);
//   - every profile has its own AI sign-in, like everything else in the profile;
//   - no server of ours in the middle: the browser talks to the site directly, through the profile proxy.
//
// The panel is TWO views in one strip: our thin header (startpage/ai.html) and the site itself below it. The site cannot be put
// into an iframe on our page: both claude.ai and chatgpt.com forbid that with headers, and the frame's fingerprint would be ours anyway.
// So the header and the site are neighbors, not nested.
//
// Width is three presets, not dragging the edge. There is nothing to drag the panel border with: as soon as the cursor leaves
// our header for the site page, events go to the site, not to us. Honest buttons beat a handle that slips away.
import { sharedAgent } from './agent'
import { WebContentsView, clipboard, type BaseWindow, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { toJs } from '../shared/vjs'
import { CH, type AiService, type AiPanelState } from '../shared/ipc'
import type { Tabs } from './tabs'
import type { Settings } from './settings'
import { onWindowIpc, onWindowDispose } from './window-lifetime'

const PAGES_FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
export const AI_ADDRESS: Record<AiService, string> = { claude: 'https://claude.ai/new', gpt: 'https://chatgpt.com/', agent: '' }
const WIDTHS = [360, 460, 580] as const
const HEADER_PANEL_HEIGHT = 38
const MAX_HEADER_PANEL = 220 // above this it is no longer a header but a second screen over the site

/**
 * Paste text into the chat input. Runs IN THE SITE'S PAGE (executeJavaScript), so the function must be
 * self-contained: no outside variables, only the argument. The order of attempts goes from honest to crude:
 *   1) the field the site itself considers an input (contenteditable or a textarea in a form);
 *   2) the first visible textarea;
 * and in each case we send input events, otherwise React and Vue don't notice anything appeared in the field.
 * We do NOT send: the user must see what goes out and add their own question.
 */
function pasteToChat(text: string): boolean {
  const visibly = (ee: Element): boolean => {
    const r = (ee as HTMLElement).getBoundingClientRect()
    return r.width > 40 && r.height > 10
  }
  const fields = [...document.querySelectorAll('[contenteditable="true"], textarea')].filter(visibly) as HTMLElement[]
  const field = fields[fields.length - 1] // chat input fields are at the bottom of the page
  if (!field) return false
  field.focus()
  if (field instanceof HTMLTextAreaElement) {
    const ss = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    const was = field.value
    const became = was ? was + '\n' + text : text
    if (ss) ss.call(field, became); else field.value = became
  } else {
    // contenteditable: insert as input, not via innerHTML, the chat editor builds its own markup itself
    const okFlag = document.execCommand('insertText', false, (field.textContent ? '\n' : '') + text)
    if (!okFlag) field.append(document.createTextNode(text))
  }
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

/** Collect http(s) links from the chat page: both real links and addresses written as text. Also self-contained. */
function collectFromPage(): string[] {
  const output: string[] = []
  const add = (ss: string) => { const tt = ss.replace(/[),.;'"»]+$/, ''); if (/^https?:\/\/[^\s]+$/i.test(tt) && !output.includes(tt)) output.push(tt) }
  for (const a of document.querySelectorAll('a[href]')) add((a as HTMLAnchorElement).href)
  const text = document.body ? document.body.innerText.slice(-20000) : ''
  for (const mm of text.match(/https?:\/\/[^\s<>"']+/gi) ?? []) add(mm)
  return output.slice(0, 12)
}

export class AiPanel {
  private header: WebContentsView | null = null
  private site: WebContentsView | null = null
  private siteProfile = -1 // which profile the site was started for: the partition of a ready view cannot be changed
  private opened = false
  private featureGeneration = 0
  private service: AiService
  private widthPx: number
  private preparingProfile = -1
  private preparing = false // while the site is starting up, a second press must not start a second one
  private unloadTimer: NodeJS.Timeout | null = null // a closed panel releases the site not at once but after a delay
  private links2: string[] = [] // links found in the reply: shown as buttons, opened only on the user's click
  private headerHeight = HEADER_PANEL_HEIGHT // grows for a second row, see CHANNEL.aiHeight

  constructor(private win: BaseWindow, private tabList: Tabs, private settings: Settings) {
    const pp = settings.get().aiPanel
    this.service = pp?.service === 'gpt' ? 'gpt' : pp?.service === 'agent' ? 'agent' : 'claude'
    this.widthPx = WIDTHS.includes((pp?.widthPx ?? 0) as (typeof WIDTHS)[number]) ? (pp!.widthPx as number) : WIDTHS[1]

    // Channels are shared by all windows, so we take only calls from the header of OUR panel
    const ownOne = (e: IpcMainEvent) => !!this.header && e.sender === this.header.webContents
    onWindowIpc(win, CH.aiClose, (e) => { if (ownOne(e)) this.close() })
    // The panel header expands for a second row (links from the reply). The page computes the height itself: only it knows
    // how many rows came out. Without this the view stayed 38 px and the links were cut off, spilling in scraps onto the site.
    onWindowIpc(win, CH.aiHeight, (e, px: unknown) => {
      if (!ownOne(e) || typeof px !== 'number' || !Number.isFinite(px)) return
      const nn = Math.max(HEADER_PANEL_HEIGHT, Math.min(MAX_HEADER_PANEL, Math.round(px)))
      if (nn === this.headerHeight) return
      this.headerHeight = nn
      console.log('[AI panel] the header became', nn, 'px (a second row with links)')
      this.layout()
    })
    onWindowIpc(win, CH.aiService, (e, ss: unknown) => { if (ownOne(e) && (ss === 'claude' || ss === 'gpt' || ss === 'agent')) void this.setService(ss) })
    onWindowIpc(win, CH.aiRefresh, (e) => { if (ownOne(e)) this.site?.webContents.reload() })
    onWindowIpc(win, CH.aiWider, (e) => { if (ownOne(e)) this.nextWidth() })
    onWindowIpc(win, CH.aiToTab, (e) => {
      if (!ownOne(e) || !this.currentSite()) return
      const url = this.site?.webContents.getURL()
      if (url && /^https?:/.test(url)) this.tabList.create(url)
      this.close()
      // The content moved to a tab: keeping it in the panel too would mean two processes for one page
      this.detachSite()
    })
    // --- panel-to-browser link (item 9 of the plan) ---
    //
    // WHY "THE AI CONTROLS THE BROWSER ITSELF" IS NOT DONE. We have no API key and no structured answer: the panel shows
    // an ordinary site, and all we can read is its DOM. Parsing the reply text and executing it as commands
    // would give someone else's page the right to open anything in the user's profile. So the link is two-way, but
    // THE USER ALWAYS DECIDES: we give the chat what they ask us to give, and open only links they
    // clicked themselves. The site initiates nothing.
    // ADDENDUM 2026-12-04: the semi-automatic "snapshot for the agent" / "run the reply". The principle is the same, the user decides: they send the snapshot to the chat,
    // the reply is applied only by their button, risky clicks and passwords from chat are never run (see agent.ts -> runFromChat).
    onWindowIpc(win, CH.aiFromPage, (e) => { if (ownOne(e)) void this.takeFromPage() })
    onWindowIpc(win, CH.aiLinks, (e) => { if (ownOne(e)) void this.collectLinks() })
    onWindowIpc(win, CH.aiAgentSnapshot, (e) => { if (ownOne(e) && this.settings.enabled('agent')) void this.agentSnapshotCall() })
    onWindowIpc(win, CH.aiAgentPerform, (e) => { if (ownOne(e) && this.settings.enabled('agent')) void this.agentPerformCall() })
    onWindowIpc(win, CH.aiOpen, (e, url: unknown) => {
      if (!ownOne(e) || !this.currentSite() || typeof url !== 'string' || !/^https?:\/\//i.test(url) || !this.links2.includes(url)) return
      // Open in a tab of the SAME profile: the panel lives in its partition, and a link from chat must not drag
      // the user into another profile
      this.tabList.create(url)
    })
    // Switching tabs puts overlays back on top; the panel must also stay on top (it is a neighbor of the page, but views
    // stack in the order they were added)
    tabList.toTop.push(() => { if (this.opened) this.toTop() })
    const previousSelect=tabList.onSelect
    tabList.onSelect=()=>{previousSelect?.();if(this.site)sharedAgent?.cancelChatFor(this.site.webContents)}
    onWindowDispose(win, () => { this.destroy() })
  }

  /**
   * "From the page": give the chat the address, title and selected text of the active tab.
   * We insert into the site's input field ourselves: on claude.ai and chatgpt.com it is a contenteditable or a textarea. If the field is not
   * found (the site was redesigned), the text goes to the clipboard and the user pastes it by hand: losing it silently
   * is not allowed, and guessing someone else's markup forever won't work.
   */
  private currentSite(): WebContentsView | null {
    return this.opened&&this.site&&this.siteProfile===this.tabList.profileForPanel()&&!this.site.webContents.isDestroyed()?this.site:null
  }
  private sameBoundary(site:WebContentsView,generation:number,wc?:Electron.WebContents):boolean {
    return this.featureGeneration===generation&&this.currentSite()===site&&(!wc||(this.tabList.currentForPanel()===wc&&!wc.isDestroyed()))
  }
  /** Profile switches and edits invalidate both a pending open and the old site. */
  invalidateProfile(id?:number):void {
    if(id!==undefined&&this.siteProfile!==id&&this.preparingProfile!==id)return
    this.featureGeneration++
    const old=this.site?.webContents
    if(old)sharedAgent?.cancelChatFor(old)
    this.close();this.cancelUnload();this.detachSite();this.links2=[]
    if(this.header){try{this.win.contentView.removeChildView(this.header);this.header.webContents.close()}catch{};this.header=null}
  }
  private async takeFromPage(): Promise<void> {
    const wc = this.tabList.currentForPanel(),site=this.currentSite(),generation=this.featureGeneration
    if (!wc || !site) { this.say('ai.noPage'); return }
    const url = wc.getURL()
    if (!/^https?:/i.test(url)) { this.say('ai.noPage'); return }
    let selected = ''
    try { selected = String(await wc.executeJavaScript('String(getSelection ? getSelection() : "").slice(0, 4000)', true) ?? '') } catch { /* the page did not answer: we make do with the address */ }
    if(!this.sameBoundary(site,generation,wc)||wc.getURL()!==url)return
    // Do not automatically hand query strings, fragments or URL credentials to a chat.
    const share=new URL(url);share.username='';share.password='';share.search='';share.hash=''
    const text = [wc.getTitle(), share.href, selected.trim()].filter(Boolean).join('\n')
    let inserted = false
    try {
      inserted = Boolean(await site.webContents.executeJavaScript(`(${pasteToChat.toString()})(${toJs(text)})`, true))
    } catch { inserted = false }
    if(!this.sameBoundary(site,generation,wc))return
    if (inserted) { this.say('ai.sent'); return }
    clipboard.writeText(text)
    this.say('ai.copied')
  }

  /**
   * "Links from the reply": collect http(s) links from the chat page and show them in the header as buttons.
   * We take both explicit links and addresses from the text (an AI often writes them in words, with no markup). We open nothing ourselves:
   * it is someone else's page, and the decision to "open" belongs to the user.
   */
  private async collectLinks(): Promise<void> {
    const site=this.currentSite(),generation=this.featureGeneration
    if (!site) { this.say('ai.noLinks'); return }
    let links2: string[] = []
    try {
      const rr = await site.webContents.executeJavaScript(`(${collectFromPage.toString()})()`, true)
      if (Array.isArray(rr)) links2 = rr.filter((x): x is string => typeof x === 'string' && /^https?:\/\//i.test(x)).slice(0, 12)
    } catch { links2 = [] }
    if(!this.sameBoundary(site,generation))return
    this.links2 = links2
    this.sendState()
    if (!links2.length) this.say('ai.noLinks')
  }

  /** "Snapshot for the agent": put a numbered snapshot of the active page with an instruction into the chat field. The user sends it. */
  private async agentSnapshotCall(): Promise<void> {
    const wc=this.tabList.currentForPanel(),site=this.currentSite(),generation=this.featureGeneration
    if(!wc||!site||!sharedAgent||!/^https?:/i.test(wc.getURL())){this.say('ai.noPage');return}
    const current=()=>this.sameBoundary(site,generation,wc)
    const text=await sharedAgent.snapshotForChat(wc,site.webContents,current)
    if(!current())return
    if (!text) { this.say('ai.noPage'); return }
    let inserted = false
    try { inserted = Boolean(await site.webContents.executeJavaScript(`(${pasteToChat.toString()})(${toJs(text)})`, true)) } catch { inserted = false }
    if(!current())return
    if (inserted) { this.say('ai.agentSent'); return }
    clipboard.writeText(text)
    this.say('ai.copied')
  }

  /** "Run the reply": read the last chat reply, take the "SILAS: ..." lines and run them in the active page. The decision is the user's button. */
  private async agentPerformCall(): Promise<void> {
    const wc=this.tabList.currentForPanel(),site=this.currentSite(),generation=this.featureGeneration
    if(!wc||!site||!sharedAgent){this.say('ai.noPage');return}
    const current=()=>this.sameBoundary(site,generation,wc)
    let text=''
    try{text=String(await site.webContents.executeJavaScript('document.body ? document.body.innerText.slice(-12000) : ""',true)??'')}catch{}
    if(!current())return
    const rr=await sharedAgent.performFromChat(wc,text,site.webContents,current)
    if(!current())return
    this.say(rr.executed + rr.skipped === 0 ? 'ai.agentNone' : rr.skipped ? 'ai.agentSkipped' : 'ai.agentDone')
  }

  private say(key: string): void {
    if (this.header && !this.header.webContents.isDestroyed()) this.header.webContents.send(CH.aiSay, key)
  }

  isThere(): boolean { return this.opened }

  async toggle(): Promise<void> { if (this.opened) this.close(); else await this.open() }

  async open(service?: AiService): Promise<void> {
    const next = service ?? (this.settings.enabled(this.service) ? this.service : this.services()[0])
    if (!next || !this.settings.enabled(next)) return
    service = next
    if (this.preparing) return
    const generation = this.featureGeneration,profile=this.tabList.profileForPanel()
    if(profile<=0)return
    this.preparingProfile=profile
    this.cancelUnload() // the panel is needed again: reset the unload timer
    if (service && service !== this.service) { this.service = service; this.remember(); if (this.site) { this.detachSite() } }
    // The profile changed since last time: bring the site up again, the partition (and so sign-in and cookies) of a view is immutable
    if (this.site && this.siteProfile !== this.tabList.profileForPanel()) this.detachSite()
    this.preparing = true
    try {
      this.header ??= this.createHeader()
      if (!this.site) {
        // The agent is our page (startpage/agent.html), not a foreign site: an ordinary partition, it does not go out by itself
        const v = this.service === 'agent' ? this.createAgent() : await this.tabList.viewForPanel(AI_ADDRESS[this.service])
        if (!v) return // without a profile and without a sign-in by number we don't bring the panel up: that would be network traffic on behalf of who knows whom
        if (generation !== this.featureGeneration || profile!==this.tabList.profileForPanel() || !this.settings.enabled(this.service)) { v.webContents.close(); return }
        this.site = v
        this.siteProfile = profile
      }
      this.opened = true
      this.toTop()
      this.layout()
      this.tabList.setRightInset(this.widthPx)
      this.sendState()
      this.site.webContents.focus()
    } finally { this.preparing = false;this.preparingProfile=-1 }
  }

  close(): void {
    if (!this.opened) return
    if(this.site)sharedAgent?.cancelChatFor(this.site.webContents)
    this.opened = false
    for (const v of [this.header, this.site]) if (v) { try { this.win.contentView.removeChildView(v) } catch { /* was not in the window */ } }
    // We do NOT destroy the site at once: the user closed the panel for a minute, and reloading the AI chat means losing it.
    // But we can't keep it forever either: a closed panel is a background page that eats as much memory as
    // a tab, and memory is tight. So we unload on the same schedule as tabs (0 means the user disabled sleep).
    this.startUpload()
    this.tabList.setRightInset(0)
    this.tabList.focus()
  }

  private services(): AiService[] { return (['claude', 'gpt', 'agent'] as const).filter((id) => this.settings.enabled(id)) }

  featuresChanged(): void {
    if (!this.settings.enabled(this.service)) {
      this.featureGeneration++
      this.close()
      this.cancelUnload()
      this.detachSite()
    }
    this.sendState()
  }

  /** How long a closed panel keeps the site in memory: we take the tab sleep timeout, a closed panel is the same background page. */
  private startUpload(): void {
    this.cancelUnload()
    const minVal = this.settings.get().sleep?.tabMinutes ?? 0
    if (minVal <= 0) return
    this.unloadTimer = setTimeout(() => { this.unloadTimer = null; if (!this.opened) this.detachSite() }, minVal * 60_000)
  }
  private cancelUnload(): void { if (this.unloadTimer) { clearTimeout(this.unloadTimer); this.unloadTimer = null } }

  /** The window closes: destroy both views, otherwise they stay alive without a window. */
  destroy(): void {
    this.featureGeneration++
    if(this.site)sharedAgent?.cancelChatFor(this.site.webContents)
    this.cancelUnload()
    this.opened = false
    for (const v of [this.header, this.site]) { try { v?.webContents.close() } catch { /* already */ } }
    this.header = null; this.site = null; this.siteProfile = -1
  }

  private createAgent(): WebContentsView | null {
    if (this.tabList.profileForPanel() <= 0) return null // without a profile the agent has nothing to browse with and nothing to answer for the network
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), additionalArguments: [INTERNAL_PAGE_ARG], sandbox: true, contextIsolation: true } })
    v.webContents.on('will-navigate', (e) => e.preventDefault())
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../startpage/agent.html')).href).catch(() => {})
    return v
  }

  private detachSite(): void {
    if (!this.site) return
    try { this.win.contentView.removeChildView(this.site) } catch { /* was not in the window */ }
    sharedAgent?.cancelChatFor(this.site.webContents)
    try { this.site.webContents.close() } catch { /* already */ }
    this.site = null
    this.siteProfile = -1
  }

  private async setService(ss: AiService): Promise<void> {
    if (!this.settings.enabled(ss)) return
    if (ss === this.service) return
    this.service = ss
    this.remember()
    this.detachSite()
    await this.open()
  }

  private nextWidth(): void {
    const i = WIDTHS.indexOf(this.widthPx as (typeof WIDTHS)[number])
    this.widthPx = WIDTHS[(i + 1) % WIDTHS.length]
    this.remember()
    if (!this.opened) return
    this.layout()
    this.tabList.setRightInset(this.widthPx)
    this.sendState()
  }

  private remember(): void { this.settings.set({ aiPanel: { service: this.service, widthPx: this.widthPx } }) }

  private createHeader(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), additionalArguments: [INTERNAL_PAGE_ARG], sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    // The panel header is one page of ours and goes nowhere (the site itself lives in the neighbor view, with the profile's partition)
    v.webContents.on('will-navigate', (e, url) => { if (!isTrustedStartURL(url)) e.preventDefault() })
    v.webContents.on('did-finish-load', () => this.sendState())
    v.webContents.on('context-menu', (_e, p) => this.onContext?.(v.webContents, p))
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../startpage/ai.html')).href).catch(() => {})
    return v
  }
  onContext: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null

  private toTop(): void {
    for (const v of [this.header, this.site]) if (v) this.win.contentView.addChildView(v)
  }

  layout(): void {
    if (!this.opened || !this.header || !this.site) return
    const { width, height } = this.win.getContentBounds()
    const top = this.tabList.headerHeightNow()
    const w = Math.min(this.widthPx, Math.max(260, width - 240)) // in a narrow window the panel yields to the page
    const x = width - w
    this.header.setBounds({ x, y: top, width: w, height: this.headerHeight })
    this.site.setBounds({ x, y: top + this.headerHeight, width: w, height: Math.max(0, height - top - this.headerHeight) })
  }

  private sendState(): void {
    const ss: AiPanelState = { service: this.service, services: this.services(), widthPx: this.widthPx, address: this.site?.webContents.getURL() ?? '', links2: this.links2 }
    if (this.header && !this.header.webContents.isDestroyed()) this.header.webContents.send(CH.aiState, ss)
  }
}

/** Source check for panel channels (in case a channel is called from a page that isn't ours). */
export const fromOurPage = (e: IpcMainEvent): boolean => !!e.senderFrame && e.senderFrame.url.startsWith(PAGES_FOLDER)
