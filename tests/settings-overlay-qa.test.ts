
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInContext, createContext } from 'node:vm'
import { join } from 'node:path'

const delayed = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
function element() {
  return {
    children: [] as any[], textContent: '', scrollTop: 0, hidden: false,
    classList: { add() {}, remove() {}, contains() { return false } },
    get firstElementChild() { return this.children[0] },
    replaceChildren(...v: any[]) { this.children = v },
    append(...v: any[]) { this.children.push(...v) }, focus() {},
  }
}
function harness(page: string) {
  const ui = new Map<string, ReturnType<typeof element>>()
  const $ = (id: string) => { if (!ui.has(id)) ui.set(id, element()); return ui.get(id)! }
  const bridge: Record<string, any> = {}
  const ctx = createContext({
    $, bridge, makeEl: () => element(),
    structuredClone, tr: (key: string) => key,
    overlay: () => ({}), document: { querySelectorAll: () => [] },
    MODES: { privacy: 'Privacy' },
    console: { warn() {}, log() {} },
  })
  const run = (code: string) => runInContext(code, ctx)
  run(readFileSync(join(process.cwd(), 'src', 'startpage', page + '.js'), 'utf8'))
  return { $, bridge, ctx, run }
}
test('a late settings refresh does not overwrite the next section subtitle', async () => {
  const h = harness('settings'), gate = delayed<void>()
  Object.assign(h.ctx, { APP_SECTIONS: {
    a: { header2: 'A', under: () => 'A subtitle', bodyData: () => ['A'] },
    b: { header2: 'B', under: () => 'B subtitle', bodyData: () => ['B'] },
  } })
  await h.run("open('a')")
  h.ctx.APP_SECTIONS.a.prepare = () => gate.promise
  const old = h.run('refresh()')
  await h.run("open('b')")
  gate.resolve(); await old
  assert.equal(h.$('heading').textContent, 'B')
  assert.equal(h.$('subheading').textContent, 'B subtitle')
  assert.deepEqual(h.$('scroll').firstElementChild.children, ['B'])
})
test('overlapping refreshes on the same section render only the latest', async () => {
  const h = harness('settings'), a = delayed<void>(), b = delayed<void>()
  let count = 0, drawn = 0
  Object.assign(h.ctx, { APP_SECTIONS: {
    a: { header2: 'A', under: () => 'A', bodyData: () => [++drawn] },
  } })
  await h.run("open('a')")
  h.ctx.APP_SECTIONS.a.prepare = () => (++count === 1 ? a.promise : b.promise)
  const first = h.run('refresh()'), second = h.run('refresh()')
  b.resolve(); await second; a.resolve(); await first
  assert.equal(drawn, 2)
  assert.deepEqual(h.$('scroll').firstElementChild.children, [2])
})
test('old profile results never replace the new profile draft', async () => {
  const h = harness('profile'), a = delayed<any>()
  const profile = (id: number, name: string) => ({ profile: { id, name, mode: 'privacy', seed: 1, mark: { color: '#ffffff' } } })
  h.bridge.profile = (id: number) => id === 1 ? a.promise : Promise.resolve(profile(2, 'new'))
  h.run('S.profileNumber=1; S.startUp=1')
  const old = h.run('loadProfile()')
  h.run('S.profileNumber=2; S.startUp=2')
  assert.equal(await h.run('loadProfile()'), true)
  a.resolve(profile(1, 'old'))
  assert.equal(await old, false)
  assert.equal(h.run('S.draft.id'), 2)
  assert.equal(h.run('S.draft.name'), 'new')
})
test('a delayed save cannot reload or close a newly displayed profile', async () => {
  const h = harness('profile'), a = delayed<any>()
  h.bridge.save = () => a.promise
  let lookups = 0
  h.bridge.profile = () => { lookups++; throw Error('unexpected reload') }
  h.run("S.profileNumber=1; S.startUp=1; S.draft={id:1,name:'old',mode:'privacy',fp:{}}")
  const old = h.run('save()')
  h.run("S.profileNumber=2; S.startUp=2; S.draft={id:2,name:'new',mode:'privacy',fp:{}}")
  a.resolve(null)
  assert.equal(await old, false)
  assert.equal(lookups, 0)
  assert.equal(h.run('S.draft.name'), 'new')
})


test('form rows provide a name for a single toggle or input, but preserve explicit labels', () => {
  function node(tag: string, cls = '', text = '') {
    const attrs = new Map<string,string>()
    return {
      tag, cls, text, children: [] as any[],
      append(...els: any[]) { this.children.push(...els) },
      matches(q: string) { return q.split(',').some(v => { const name=v.trim(); return name.startsWith('.') ? cls.split(' ').includes(name.slice(1)) : name===tag }) },
      setAttribute(k: string,v: string){attrs.set(k,v)}, hasAttribute(k: string){return attrs.has(k)}, getAttribute(k: string){return attrs.get(k)??null},
      querySelector(q: string){return this.children.find(x=>x.matches(q))??null},
    }
  }
  const ctx=createContext({ window:{silasStart:{}}, makeEl:node })
  runInContext(readFileSync(join(process.cwd(),'src/startpage/kit.js'),'utf8'),ctx)
  const toggle=node('button','toggle'), input=node('input','field'), dropdown=node('div','dd'), choice=node('button','choice')
  dropdown.append(choice); input.setAttribute('aria-label','explicit')
  Object.assign(ctx,{toggle,input,dropdown})
  runInContext("line('Search suggestions','',toggle);line('Name','',input);line('Search engine','',dropdown)",ctx)
  assert.equal(toggle.getAttribute('aria-label'),'Search suggestions')
  assert.equal(input.getAttribute('aria-label'),'explicit')
  assert.equal(choice.getAttribute('aria-label'),'Search engine')
})

test('About uses trusted build platform, not the web page fingerprint, for portable instructions', () => {
  const ui = (windowsBuild: boolean, enabled: boolean) => {
    const ctx = createContext({
      tr: (key: string) => key, S: { port: { enabled, windowsBuild, label: windowsBuild ? 'synthetic-marker' : '', refusal: '' }, settings: {}, upd: {} },
      navigator: { platform: windowsBuild ? 'MacIntel' : 'Win32' },
      SECTION_ACCOUNT: {}, SECTION_BACKUPS: {}, SECTION_SITES: {}, SECTION_HOTKEYS: {},
      $: () => ({ addEventListener() {} }),
      block: (...args: unknown[]) => args, line: (...args: unknown[]) => args, button: (...args: unknown[]) => ({ args }), makeEl: (...args: unknown[]) => args, switchEl: (...args: unknown[]) => args,
    })
    runInContext(readFileSync(join(process.cwd(),'src/startpage/sections-app.js'),'utf8'),ctx)
    return JSON.stringify(runInContext('APP_SECTIONS.o.bodyData()',ctx))
  }
  assert.match(ui(true,false), /port\.body"/)
  assert.match(ui(true,false), /port\.markHint/)
  assert.match(ui(false,false), /port\.bodyOther/)
  assert.doesNotMatch(ui(false,false), /port\.markHint|synthetic-marker/)
  assert.match(ui(false,true), /port\.onShort/)
})
