import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

// Exercise the real installer script against the actual step IDs and markup.
// This mocks only WebView and IPC; no host files, processes or registry are changed.
const html = readFileSync('installer/ui/index.html', 'utf8')
const script = readFileSync('installer/ui/app.js', 'utf8')
const existing = 'C:\\Test\\Silas'
function element(id = '', key = '') {
  const classes = new Set<string>()
  return { id, dataset: { i: key, l: '' }, hidden: false, checked: false, disabled: false, readOnly: false,
    textContent: '', value: '', style: {}, onclick: () => {}, onchange: () => {},
    classList: { toggle: (cls: string, value: boolean) => value ? classes.add(cls) : classes.delete(cls), contains: (cls: string) => classes.has(cls) } }
}
async function setup(prior: string | null, failInstall = false) {
  const nodes = new Map<string, ReturnType<typeof element>>()
  for (const match of html.matchAll(/<[^>]+ id="([^"]+)"[^>]*>/g)) {
    const node = element(match[1], match[0].match(/data-i="([^"]+)"/)?.[1] || '')
    node.hidden = /\bhidden\b/.test(match[0]); node.checked = /\bchecked\b/.test(match[0]); nodes.set(node.id, node)
  }
  const get = (id: string) => { const node = nodes.get(id); assert.ok(node, id); return node }
  const steps = [...html.matchAll(/<section class="step(?: on)?" id="([^"]+)"/g)].map(m => get(m[1]))
  const headings = new Map([...html.matchAll(/<section class="step(?: on)?" id="([^"]+)"[^>]*>\s*<h1 data-i="([^"]+)"/g)].map(m => [m[1], element('',m[2])]))
  headings.set('s3',element('', 'doneTitle'))
  const dots = Array.from({length: 4}, () => element())
  const lang = ['en','ru'].map(l => { const node=element(); node.dataset.l=l; return node })
  const calls: { command: string; args: any }[] = []
  const doc = { documentElement: {lang: ''}, getElementById: get, querySelector: (q: string) => headings.get(q.split(' ')[0].slice(1)),
    querySelectorAll: (q: string) => q === '.step' ? steps : q === '#dots i' ? dots : q === '#lang button' ? lang : q === '[data-i]' ? [...nodes.values(),...headings.values()].filter(n => n.dataset.i) : [] }
  const win = { close() {}, minimize() {} }
  const tauri = { core: { invoke: async (command: string,args: any) => { calls.push({command,args}); if(command==='default_dir')return 'C:\\Default\\Silas'; if(command==='installed_dir')return prior; if(command==='payload_size')return 12345678; if(command==='install'){if(failInstall)throw Error('locked');return existing+'\\Silas.exe'} } }, event: {listen(){}}, window:{getCurrentWindow:()=>win} }
  await runInNewContext(script,{document:doc,window:{__TAURI__:tauri},setTimeout:(fn:()=>void)=>fn()})
  function active() { return steps.filter(n=>n.classList.contains('on')).map(n=>n.id).join(',') }
  async function press(id:string) { await get(id).onclick() }
  return {get,active,press,calls,dots,lang,headings}
}

test('fresh install ends on success and never invokes uninstall',async()=>{
  const s=await setup(null);assert.equal(s.active(),'s0');assert.equal(s.get('un0').hidden,true)
  await s.press('un0');assert.equal(s.active(),'s0');await s.press('go0');assert.equal(s.active(),'s1')
  await s.press('go1');assert.equal(s.active(),'s3');await s.press('go4');assert.equal(s.calls.filter(c=>c.command==='uninstall').length,0)
  assert.equal(s.calls.filter(c=>c.command==='install').length,1);assert.equal(s.get('dots').hidden,false)
})
test('existing install updates the registered directory, with no deletion or data wipe',async()=>{
  const s=await setup(existing);assert.equal(s.active(),'s0');assert.equal(s.get('dir').readOnly,true)
  assert.equal(s.get('go0').textContent,'Update');assert.equal(s.get('go1').textContent,'Update')
  await s.lang[1].onclick();assert.equal(s.headings.get('s0')?.textContent,'Обновление Silas')
  await s.press('go0');s.get('dir').value='C:\\Other';await s.press('go1');assert.equal(s.active(),'s3')
  assert.equal(s.headings.get('s3')?.textContent,'Silas обновлён');assert.equal(s.calls.find(c=>c.command==='install')?.args.opts.dir,existing)
  assert.equal(s.calls.filter(c=>c.command==='uninstall').length,0)
})
test('explicit uninstall is a separate route; wipe is off by default and cancellation is safe',async()=>{
  const s=await setup(existing);s.get('wipe').checked=true;await s.press('un0');assert.equal(s.active(),'s4');assert.equal(s.get('wipe').checked,false);assert.equal(s.get('dots').hidden,true)
  await s.press('back4');assert.equal(s.active(),'s0');assert.equal(s.calls.filter(c=>c.command==='uninstall').length,0)
  await s.press('un0');await s.press('go4');assert.equal(s.active(),'s5');assert.equal(s.calls.find(c=>c.command==='uninstall')?.args.removeData,false)
})
test('failed update returns to the installation page, not removal',async()=>{
  const s=await setup(existing,true);await s.press('go0');await s.press('go1');assert.equal(s.active(),'s1');assert.equal(s.get('err').hidden,false)
  assert.equal(s.calls.filter(c=>c.command==='uninstall').length,0)
})
