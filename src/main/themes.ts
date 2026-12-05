// Themes: built-in (shared/theme.ts, cannot be edited or deleted) + user ones from userData/themes/*.json.
// The chosen one is in settings.json. Any theme passes validateTheme(): both imported and one lying in the folder
// (anyone could have put a file there). A custom theme is edited right in the file: the edit applies to all windows and is written to disk at once,
// there is no "Save" button.
import { app, dialog, shell, webContents, type BaseWindow } from 'electron'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { join } from 'node:path'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { EXTENSION, FormatError, checkContent, unpack, pack, type ArchiveFile } from './silastheme'
import { BUILT_IN, BACKGROUND_FACTORY, SURFACE_FACTORY, OPACITY_BY_TYPE, DIMMING_BY_TYPE, checkTheme, type Theme, type SurfaceType, type SurfaceItem } from '../shared/theme'
import { CH } from '../shared/ipc'
import type { ThemeEdits } from '../shared/ipc'
import type { Settings } from './settings'
import { LOOK_FACTORY, lookCopy, checkLook, type Look } from '../shared/look'
import { tr } from '../shared/i18n'

const MAX_SIZE = 20 * 1024 // a theme is a handful of colors; a file larger than 20 KB is certainly not a theme
const FACTORY = BUILT_IN[0]
type Errors = { errors: string[] }

export class Themes {
  private folder = join(app.getPath('userData'), 'themes')
  readonly mediaFolder = join(app.getPath('userData'), 'themes', 'media')
  // The pictures of built-in themes ride inside the app (assets/backgrounds) and are copied into media at launch: after that they behave
  // like any background file, and there is still no network at all. An existing file is not overwritten: the user may have replaced it.
  private bringBackgrounds(): void {
    try {
      const from = join(app.getAppPath(), 'assets', 'backgrounds')
      if (!existsSync(from)) return
      mkdirSync(this.mediaFolder, { recursive: true })
      for (const nameText of readdirSync(from)) {
        if (!/.jpe?g$/i.test(nameText)) continue
        const vv = join(this.mediaFolder, 'bg-' + nameText)
        if (!existsSync(vv)) copyFileSync(join(from, nameText), vv)
      }
    } catch { /* without pictures a theme stays a palette: we do not fail */ }
  }
  private custom: Array<{ theme: Theme; file: string }> = []
  onChange2: ((tt: Theme) => void) | null = null

  constructor(private settings: Settings, private win: () => BaseWindow | null) {
    this.bringBackgrounds()
    mkdirSync(this.folder, { recursive: true })
    this.reread()
    this.migrateOldLook()
  }

  // The layout (header + start page) is part of the theme. We read it from the current one; if it has none, the factory one.
  kind(): Look { const rr = this.current().layout; return lookCopy(rr ?? LOOK_FACTORY) }

  // Migration: the layout used to lie in settings.json (the "look" field). We read it, carry it into the theme, delete the field: a user who set up the header
  // yesterday must not see the factory look after an update. A built-in theme is not edited: the layout goes into a copy "My theme".
  // The old field is erased only after a successful write: if the write failed it stays and the transfer repeats at the next launch.
  private migrateOldLook(): void {
    const raw = this.settings.oldLook()
    if (raw === undefined) return
    try {
      const vv = checkLook(raw)
      if (JSON.stringify(vv) !== JSON.stringify(LOOK_FACTORY)) {
        const zz = this.record()
        if (zz && !zz.theme.layout) this.writeLayout(zz, vv)
        else if (!zz) { this.create(tr('m.themes.myTheme'), 'current'); const nn = this.record(); if (nn) this.writeLayout(nn, vv) }
      }
      this.settings.removeOldLook()
    } catch { /* it did not work: the field stays in settings.json, we will carry it over at the next launch */ }
  }
  private writeLayout(zz: { theme: Theme; file: string }, vv: Look | null): boolean {
    const until = this.themeFiles(zz.theme)
    const nn: Theme = { ...zz.theme }
    if (vv) nn.layout = vv; else delete nn.layout
    const rr = checkTheme(nn)
    if ('errors' in rr) return false
    writeFileSync(zz.file, JSON.stringify(rr.theme, null, 2))
    zz.theme = rr.theme
    const after = this.themeFiles(rr.theme)
    for (const ff of until) if (!after.has(ff)) this.removeIfNobody(ff)
    return true
  }
  // The layout is changed by the user (dragging the header, start page blocks). It cannot be written into a built-in theme, so we make a copy "My theme"
  // and write into it: the change is not lost and the built-in stays as it was. Factory layout = no field in the theme.
  setLookValue(raw: unknown): void {
    const vv = checkLook(raw), factoryOne = JSON.stringify(vv) === JSON.stringify(LOOK_FACTORY)
    let zz = this.record()
    if (!zz) { if (factoryOne) return; this.create(tr('m.themes.myTheme'), 'current'); zz = this.record() }
    if (!zz || !this.writeLayout(zz, factoryOne ? null : vv)) return
    this.broadcastLook() // look only: the theme did not change, and there is no need to restart the background motif/video over a moved block
  }
  broadcastLook(): void {
    const kind = this.kind()
    for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) wc.send(CH.kind, kind)
  }

  private reread(): void {
    this.custom = []
    for (const ff of readdirSync(this.folder).filter((x) => x.toLowerCase().endsWith('.json'))) {
      try {
        const pp = join(this.folder, ff)
        if (statSync(pp).size > MAX_SIZE) continue
        const rr = checkTheme(renameLegacyKeys(JSON.parse(readFileSync(pp, 'utf8'))))
        if ('theme' in rr && !BUILT_IN.some((tt) => tt.name === rr.theme.name) && !this.custom.some((x) => x.theme.name === rr.theme.name)) this.custom.push({ theme: rr.theme, file: pp })
      } catch { /* a broken or foreign file in the themes folder: we skip it */ }
    }
  }

  all(): Theme[] { return [...BUILT_IN, ...this.custom.map((x) => x.theme)] }
  // Names the built-in themes had before they were renamed to English: a saved choice keeps working.
  private static readonly OLD_NAMES: Record<string, string> = { 'Сталь': 'Steel', 'Галактика': 'Galaxy', 'Терминал': 'Terminal', 'Тайная вечеря': 'Last Supper', 'Афинская школа': 'School of Athens', 'Звёздная ночь': 'Starry Night', 'Большая волна': 'Great Wave', 'Восход': 'Sunrise', 'Бриг': 'Brig' }
  current(): Theme { const saved = this.settings.get().theme; const name = Themes.OLD_NAMES[saved] ?? saved; return this.all().find((tt) => tt.name === name) ?? FACTORY }
  builtInOne(tt: Theme = this.current()): boolean { return BUILT_IN.some((x) => x.name === tt.name) }
  private record() { return this.custom.find((x) => x.theme.name === this.current().name) }
  private fileBy(nameText: string): string { return join(this.folder, nameText.replace(/[^\p{L}\p{N}_-]+/gu, '_') + '.json') } // file name from the validated name: no "../"
  private freeName(base: string): string {
    let ii = base.slice(0, 40), n = 2
    while (this.all().some((tt) => tt.name === ii)) ii = `${base.slice(0, 36)} ${n++}`
    return ii
  }

  select(nameText: string): void {
    const tt = this.all().find((x) => x.name === nameText)
    if (!tt) return
    this.settings.set({ theme: tt.name, themeEdits: null as never })
    this.broadcast(this.current())
  }

  // Broadcast to all OUR windows (file://), we do not send the theme to sites
  broadcast(tt: Theme): void {
    const kind = this.kind()
    for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) { wc.send(CH.theme, tt); wc.send(CH.kind, kind) }
    this.onChange2?.(tt)
  }

  // An edit from the editor: only a CUSTOM theme. We validate the merged theme entirely; if it fails, we write nothing
  edit(pp: ThemeEdits): { ok: true } | Errors {
    const zz = this.record()
    if (!zz) return { errors: [tr('m.themes.builtThemeTEditedFirst')] }
    const tt = zz.theme
    const motif = pp.motif ?? tt.motif
    const rawOne = {
      ...tt,
      tokens: { ...tt.tokens, ...(pp.tokens ?? {}) },
      motif: motif,
      settingsMotif: { ...(motif === tt.motif ? tt.settingsMotif : {}), ...(pp.settingsMotif ?? {}) }, // another motif has its own settings
      params: { ...(tt.params ?? {}), ...(pp.params ?? {}) },
    }
    // Background file: merge with the current; null means remove. The file must really lie in the media folder (the name is already checked by validateTheme)
    const oldFiles = this.themeFiles(tt)
    if (pp.backgroundPage === null) delete (rawOne as Record<string, unknown>).backgroundPage
    else if (pp.backgroundPage) {
      const merged = { ...(tt.backgroundPage ?? BACKGROUND_FACTORY), ...pp.backgroundPage }
      if (typeof merged.file === 'string' && !existsSync(join(this.mediaFolder, merged.file))) return { errors: [tr('m.themes.backgroundFileNotMediaFolder')] }
      ;(rawOne as Record<string, unknown>).backgroundPage = merged
    }
    // Surfaces: merge per element over the current; null on an element means remove
    if (pp.surfaces) {
      const sl: Record<string, unknown> = { ...(tt.surfaces ?? {}) }
      for (const [ee, vv] of Object.entries(pp.surfaces)) {
        if (vv === null) delete sl[ee]
        else if (vv && typeof vv === 'object') {
          const type = (vv.type ?? (sl[ee] as { type?: SurfaceType } | undefined)?.type ?? 'glass') as SurfaceType
          sl[ee] = { ...SURFACE_FACTORY, alpha: OPACITY_BY_TYPE[type], dim: DIMMING_BY_TYPE[type], ...((sl[ee] as object) ?? {}), ...vv }
        }
      }
      ;(rawOne as Record<string, unknown>).surfaces = sl
    }
    // Per-element colors: merge per element, null on a key returns it to the shared value, null on an element removes all its overrides
    if (pp.spot) {
      const sl: Record<string, Record<string, string>> = JSON.parse(JSON.stringify(tt.spot ?? {}))
      for (const [ee, cc] of Object.entries(pp.spot)) {
        if (cc === null) { delete sl[ee]; continue }
        sl[ee] = { ...(sl[ee] ?? {}) }
        for (const [kk, vv] of Object.entries(cc as Record<string, string | null>)) { if (vv === null) delete sl[ee][kk]; else sl[ee][kk] = vv }
        if (!Object.keys(sl[ee]).length) delete sl[ee]
      }
      ;(rawOne as Record<string, unknown>).spot = sl
    }
    // null in an edit means "back to factory": we remove the key
    for (const [kk, vv] of Object.entries(pp.params ?? {})) if (vv === null) delete (rawOne.params as Record<string, unknown>)[kk]
    for (const [kk, vv] of Object.entries(pp.tokens ?? {})) if (vv === null) delete (rawOne.tokens as Record<string, unknown>)[kk]
    for (const [kk, vv] of Object.entries(pp.settingsMotif ?? {})) if (vv === null) delete (rawOne.settingsMotif as Record<string, unknown>)[kk]
    const rr = checkTheme(rawOne)
    if ('errors' in rr) return { errors: rr.errors }
    writeFileSync(zz.file, JSON.stringify(rr.theme, null, 2))
    zz.theme = rr.theme
    const newOnes = this.themeFiles(rr.theme)
    for (const ff of oldFiles) if (!newOnes.has(ff)) this.removeIfNobody(ff)
    this.broadcast(rr.theme)
    return { ok: true }
  }

  // All media files the theme refers to (the page background and picture surfaces)
  private themeFiles(tt: Theme): Set<string> {
    const nn = new Set<string>()
    if (tt.backgroundPage) nn.add(tt.backgroundPage.file)
    for (const pp of Object.values(tt.surfaces ?? {})) if (pp?.file) nn.add(pp.file)
    for (const bb of tt.layout?.start.own ?? []) if (bb.file) nn.add(bb.file)
    return nn
  }

  // A picture for an element's surface (card, panel, header...): a copy in media under the name sf-*, then an ordinary background-image
  async pickSurfacePicture(element: string): Promise<{ ok: true; file: string } | Errors | { cancel: true }> {
    if (!this.record()) return { errors: [tr('m.themes.builtThemeTEditedFirst')] }
    const okFlag = this.win()
    const filters = [{ name: tr('sapp.image'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]
    const rr = okFlag ? await dialog.showOpenDialog(okFlag, { properties: ['openFile'], filters: filters }) : await dialog.showOpenDialog({ properties: ['openFile'], filters: filters })
    const pathName = rr.filePaths[0]
    if (rr.canceled || !pathName) return { cancel: true }
    try {
      const ext = pathName.split('.').pop()!.toLowerCase()
      if (!['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return { errors: [tr('m.themes.imageRequiredJpgPngWebp')] }
      if (statSync(pathName).size > 10 * 1024 * 1024) return { errors: [tr('m.themes.imageOver10Mb')] }
      mkdirSync(this.mediaFolder, { recursive: true })
      const file = `sf-${randomBytes(6).toString('hex')}.${ext}`
      copyFileSync(pathName, join(this.mediaFolder, file))
      const pp = this.edit({ surfaces: { [element]: { type: 'picture', file: file } } })
      if ('errors' in pp) { try { unlinkSync(join(this.mediaFolder, file)) } catch { /* nothing to clean */ } return pp }
      return { ok: true, file }
    } catch { return { errors: [tr('m.themes.couldNotCopyFile')] } }
  }

  // The background file is copied into userData/themes/media: the original can be deleted, the theme lives on its own. The name is random, not from the original
  // (a file name of foreign origin can contain anything). Size: a picture up to 40 MB, video up to 300 MB: above that it is not a background but an error.
  async pickBackground(): Promise<{ ok: true; file: string; byte: number } | Errors | { cancel: true }> {
    const zz = this.record()
    if (!zz) return { errors: [tr('m.themes.builtThemeTEditedFirst')] }
    const okFlag = this.win()
    const filters = [{ name: tr('sapp.imageVideo'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm'] }]
    const rr = okFlag ? await dialog.showOpenDialog(okFlag, { properties: ['openFile'], filters: filters }) : await dialog.showOpenDialog({ properties: ['openFile'], filters: filters })
    const pathName = rr.filePaths[0]
    if (rr.canceled || !pathName) return { cancel: true }
    try {
      const ext = pathName.split('.').pop()!.toLowerCase()
      if (!['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm'].includes(ext)) return { errors: [tr('m.themes.imageJpgPngWebpGif')] }
      const byte = statSync(pathName).size
      const video = ext === 'mp4' || ext === 'webm'
      if (byte > (video ? 300 : 40) * 1024 * 1024) return { errors: [tr('m.themes.fileTooLargeMbImages', { p1: String(Math.round(byte / 1048576)) })] }
      mkdirSync(this.mediaFolder, { recursive: true })
      const file = `bg-${randomBytes(6).toString('hex')}.${ext}`
      copyFileSync(pathName, join(this.mediaFolder, file))
      const pp = this.edit({ backgroundPage: { file: file } })
      if ('errors' in pp) { try { unlinkSync(join(this.mediaFolder, file)) } catch { /* nothing to clean */ } return pp }
      return { ok: true, file, byte }
    } catch { return { errors: [tr('m.themes.couldNotCopyFile')] } }
  }
  // A picture for the user's own block on the start page: also copied into media (up to 10 MB), a random name, the prefix pic-: by it we clean orphans
  async pickPicture(): Promise<{ ok: true; file: string } | Errors | { cancel: true }> {
    const okFlag = this.win()
    const filters = [{ name: tr('sapp.image'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]
    const rr = okFlag ? await dialog.showOpenDialog(okFlag, { properties: ['openFile'], filters: filters }) : await dialog.showOpenDialog({ properties: ['openFile'], filters: filters })
    const pathName = rr.filePaths[0]
    if (rr.canceled || !pathName) return { cancel: true }
    try {
      const ext = pathName.split('.').pop()!.toLowerCase()
      if (!['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return { errors: [tr('m.themes.imageRequiredJpgPngWebp')] }
      if (statSync(pathName).size > 10 * 1024 * 1024) return { errors: [tr('m.themes.imageOver10Mb')] }
      mkdirSync(this.mediaFolder, { recursive: true })
      const file = `pic-${randomBytes(6).toString('hex')}.${ext}`
      copyFileSync(pathName, join(this.mediaFolder, file))
      return { ok: true, file }
    } catch { return { errors: [tr('m.themes.couldNotCopyFile')] } }
  }
  // Files pic-* that no theme refers to (in the block layout) are erased: the user chose a picture and changed their mind: the file does not pile up on disk
  cleanPictures(): void {
    try {
      const inUse = new Set<string>()
      for (const tt of this.all()) for (const ff of this.themeFiles(tt)) inUse.add(ff)
      for (const ff of readdirSync(this.mediaFolder)) if (ff.startsWith('pic-') && !inUse.has(ff)) unlinkSync(join(this.mediaFolder, ff))
    } catch { /* the folder does not exist yet */ }
  }
  backgroundSize(file: string): number { try { return statSync(join(this.mediaFolder, file)).size } catch { return 0 } }

  // We delete a file only when no theme refers to it (a theme copy refers to the same file)
  private removeIfNobody(file: string): void {
    if (this.all().some((tt) => this.themeFiles(tt).has(file))) return
    try { unlinkSync(join(this.mediaFolder, file)) } catch { /* already gone */ }
  }

  // A new theme: from the factory or from the current; written and selected at once
  create(nameText: string, base: 'factory' | 'current'): { ok: true; nameText: string } | Errors {
    const base2 = base === 'factory' ? FACTORY : this.current()
    const ii = this.freeName(nameText.trim() || tr('m.themes.myTheme'))
    const rr = checkTheme({ ...base2, name: ii, author: 'Me', version: '1' })
    if ('errors' in rr) return { errors: rr.errors }
    writeFileSync(this.fileBy(rr.theme.name), JSON.stringify(rr.theme, null, 2))
    this.reread()
    this.select(rr.theme.name)
    return { ok: true, nameText: rr.theme.name }
  }
  duplicate(): { ok: true; nameText: string } | Errors { return this.create(tr('m.themes.copy', { p1: String(this.current().name) }), 'current') }

  rename(nameText: string): { ok: true; nameText: string } | Errors {
    const zz = this.record()
    if (!zz) return { errors: [tr('m.themes.builtThemeTRenamed')] }
    const nn = nameText.trim().slice(0, 40)
    if (!nn) return { errors: [tr('m.themes.nameRequired')] }
    if (nn !== zz.theme.name && this.all().some((tt) => tt.name === nn)) return { errors: [tr('m.themes.themeNamedAlreadyExists', { nn: String(nn) })] }
    const rr = checkTheme({ ...zz.theme, name: nn })
    if ('errors' in rr) return { errors: rr.errors }
    const newFile = this.fileBy(nn)
    writeFileSync(newFile, JSON.stringify(rr.theme, null, 2))
    if (newFile !== zz.file) try { unlinkSync(zz.file) } catch { /* already gone */ }
    this.reread()
    this.select(nn)
    return { ok: true, nameText: nn }
  }

  deleteIt(): { ok: true } | Errors {
    const zz = this.record()
    if (!zz) return { errors: [tr('m.themes.builtThemeTDeleted')] }
    try { unlinkSync(zz.file) } catch { /* the file is already gone */ }
    this.reread()
    for (const ff of this.themeFiles(zz.theme)) this.removeIfNobody(ff)
    this.select(FACTORY.name)
    return { ok: true }
  }

  // To factory: we choose the built-in "Steel". Custom themes and their files are not touched
  reset(): void { this.select(FACTORY.name) }

  // Import: .silastheme (a zip with theme.json and media/) or an old .json. Everything is checked BEFORE writing to disk: the theme by a whitelist of fields,
  // the archive by its composition (only theme.json and media/), signatures and sizes (main/silastheme.ts). Errors as a list, in plain text.
  async importFrom(): Promise<{ ok: true; nameText: string } | Errors | { cancel: true }> {
    const okFlag = this.win()
    const filters = [{ name: tr('m.themes.silasTheme'), extensions: ['silastheme', 'json'] }]
    const rr = okFlag ? await dialog.showOpenDialog(okFlag, { properties: ['openFile'], filters: filters }) : await dialog.showOpenDialog({ properties: ['openFile'], filters: filters })
    const pathName = rr.filePaths[0]
    if (rr.canceled || !pathName) return { cancel: true }
    return this.importFile(pathName, this.layoutQuestion.bind(this))
  }
  // The dialog "also apply the block arrangement?": otherwise the user would silently lose their configured header
  private async layoutQuestion(): Promise<boolean> {
    const okFlag = this.win()
    const oo = { type: 'question' as const, buttons: [tr('m.themes.applyLayout'), tr('m.themes.appearanceOnly')], defaultId: 1, cancelId: 1, title: tr('m.themes.importTheme'), message: tr('m.themes.themeIncludesLayoutHeaderStart'), detail: tr('m.themes.applyTooIfNotTheme') }
    return (okFlag ? await dialog.showMessageBox(okFlag, oo) : await dialog.showMessageBox(oo)).response === 0
  }
  // Separate from the dialogs, so it can be tested without a window. ask is the user's decision about the arrangement.
  async importFile(pathName: string, ask: () => Promise<boolean>): Promise<{ ok: true; nameText: string } | Errors> {
    try {
      const size = statSync(pathName).size
      if (/\.silastheme$/i.test(pathName)) {
        if (size > 460 * 1048576) return { errors: [tr('m.themes.fileOver460MbNot')] }
        let parsedOut
        try { parsedOut = checkContent(unpack(readFileSync(pathName))) } catch (e) { return { errors: e instanceof FormatError ? e.reasons : [tr('m.themes.couldNotReadArchive')] } }
        return await this.acceptTheme(parsedOut.theme, parsedOut.media, ask)
      }
      if (size > MAX_SIZE) return { errors: [tr('m.themes.fileOver20KbNot')] }
      let json: unknown
      try { json = renameLegacyKeys(JSON.parse(readFileSync(pathName, 'utf8'))) } catch { return { errors: [tr('m.themes.fileNotJson')] } }
      return await this.acceptTheme(json, new Map(), ask)
    } catch { return { errors: [tr('m.themes.couldNotReadFile')] } }
  }

  private async acceptTheme(rawOne: unknown, media: Map<string, Buffer>, ask: () => Promise<boolean>): Promise<{ ok: true; nameText: string } | Errors> {
    const pp = checkTheme(rawOne)
    if ('errors' in pp) return { errors: pp.errors }
    if (BUILT_IN.some((tt) => tt.name === pp.theme.name)) return { errors: [tr('m.themes.nameTakenBuiltThemeRename', { name: String(pp.theme.name) })] }
    const tt: Theme = JSON.parse(JSON.stringify(pp.theme))
    // Arrangement: if they do not want it, their current one stays (it lives in the theme, not in settings, so we carry it into the new theme explicitly)
    let ownArrangement = false
    if (tt.layout && !(await ask())) {
      const cur = this.current().layout
      if (cur) { tt.layout = lookCopy(cur); ownArrangement = true } else delete tt.layout
    }
    // Media from the archive are copied under NEW names (a foreign name in our folder is extra trust and a risk of overwriting our own file). We rewrite the links.
    const newOnes = new Map<string, string>()
    const take = (role: string, oldThing: string, ownThing: boolean): string | null => {
      const key = role + oldThing
      if (newOnes.has(key)) return newOnes.get(key)!
      if (ownThing) return existsSync(join(this.mediaFolder, oldThing)) ? oldThing : null // a link from their own current layout: the file is already theirs
      const data = media.get(oldThing)
      if (!data) return null // the archive refers to a file that is not in it: we remove the link rather than leave it hanging
      mkdirSync(this.mediaFolder, { recursive: true })
      const nameText = `${role}${randomBytes(6).toString('hex')}.${oldThing.split('.').pop()!.toLowerCase()}`
      writeFileSync(join(this.mediaFolder, nameText), data)
      newOnes.set(key, nameText)
      return nameText
    }
    if (tt.backgroundPage) { const nn = take('bg-', tt.backgroundPage.file, false); if (nn) tt.backgroundPage.file = nn; else delete tt.backgroundPage }
    if (tt.surfaces) for (const [ee, vv] of Object.entries(tt.surfaces) as Array<[SurfaceItem, NonNullable<Theme['surfaces']>[SurfaceItem]]>) {
      if (!vv || vv.type !== 'picture') continue
      const nn = take('sf-', vv.file, false); if (nn) vv.file = nn; else delete tt.surfaces[ee]
    }
    if (tt.layout) {
      const rest = [] as typeof tt.layout.start.own
      for (const bb of tt.layout.start.own) {
        if (bb.type !== 'picture') { rest.push(bb); continue }
        const nn = take('pic-', bb.file, ownArrangement); if (nn) { bb.file = nn; rest.push(bb) }
      }
      tt.layout = { ...tt.layout, start: { ...tt.layout.start, own: rest, order: tt.layout.start.order.filter((x) => rest.some((bb) => bb.id === x) || !/^s[a-z0-9]{4,10}$/.test(x)) } }
    }
    const nameText = this.freeName(tt.name)
    const finalOne = checkTheme({ ...tt, name: nameText })
    if ('errors' in finalOne) return { errors: finalOne.errors }
    writeFileSync(this.fileBy(nameText), JSON.stringify(finalOne.theme, null, 2))
    this.reread()
    return { ok: true, nameText }
  }

  // Export: the current theme + its media in one .silastheme file (zip). The header and start page layout ride inside theme.json.
  buildArchive(tt: Theme = this.current()): Buffer {
    const files: ArchiveFile[] = [{ nameText: 'theme.json', data: Buffer.from(JSON.stringify(tt, null, 2), 'utf8') }]
    for (const ff of this.themeFiles(tt)) { try { files.push({ nameText: `media/${ff}`, data: readFileSync(join(this.mediaFolder, ff)) }) } catch { /* no file: the theme will go without it */ } }
    return pack(files)
  }
  async exportOut(): Promise<boolean> {
    const tt = this.current(), okFlag = this.win()
    const rr = await dialog.showSaveDialog(okFlag ?? undefined as never, { defaultPath: `${tt.name}${EXTENSION}`, filters: [{ name: tr('m.themes.silasTheme'), extensions: ['silastheme'] }] })
    if (rr.canceled || !rr.filePath) return false
    writeFileSync(rr.filePath, this.buildArchive(tt))
    return true
  }

  async openFolder(): Promise<void> { if (!existsSync(this.folder)) mkdirSync(this.folder, { recursive: true }); await shell.openPath(this.folder) }
}
