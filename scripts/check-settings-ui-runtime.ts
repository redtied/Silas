
import { app, BrowserWindow, ipcMain, session } from 'electron'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { writeFileSync, mkdirSync } from 'node:fs'
import { Settings } from '../src/main/settings'
import { setLanguage, tr } from '../src/shared/i18n'
import { freemem } from 'node:os'

const root = process.argv[2]
mkdirSync(join(root,'ui-profile'),{recursive:true}); app.setPath('userData', join(root, 'ui-profile'))
app.on('window-all-closed',()=>{}) // keep test app alive between language fixtures
let win: BrowserWindow | null = null
const report: unknown[] = []
const server = createServer((req,res)=>{
  const raw = req.url || ''
  if(!/^\/[A-Za-z0-9_./-]+$/.test(raw) || raw.includes('..')) {res.writeHead(404).end();return}
  const file=join(root,'pages',raw.slice(1))
  if(!existsSync(file)){res.writeHead(404).end();return}
  const type=raw.endsWith('.html')?'text/html; charset=utf-8':raw.endsWith('.js')?'application/javascript':raw.endsWith('.css')?'text/css':raw.endsWith('.woff2')?'font/woff2':'application/octet-stream'
  res.setHeader('content-type',type)
  // Same-origin CSP for local HTTP fixture only. Production is unchanged.
  const body=readFileSync(file)
  res.end(raw.endsWith('.html')?body.toString('utf8').replace(/file:/g,"'self'"):body)
})
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function until(fn: () => Promise<boolean>) {
  for (let i=0;i<60;i++) { if (await fn()) return; await sleep(100) }
  throw Error('UI condition did not become true')
}
async function run() {
  await app.whenReady()
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  const addr=server.address(); if(!addr||typeof addr==='string')throw Error('QA loopback unavailable')
  const origin='http://127.0.0.1:'+addr.port
  const settings = new Settings()
  ipcMain.handle('qa-settings', () => settings.get())
  ipcMain.handle('qa-set-settings', (_event, value) => settings.set(value))
  // Read-only update-state fixture; no real service request is performed.
  ipcMain.handle('qa-update', () => ({ isEnabled: settings.get().updates !== false, version: '1.0.2', has: null }))
  for (const lang of ['en', 'ru'] as const) {
    if (freemem()/1048576 < 740) { report.push({lang, result:'skipped: RAM guard'}); break }
    settings.set({ language: lang, searchEngine: 'google', searchTips: false, features: { gpt:true } })
    setLanguage(lang)
    const errors: string[] = []
    const failure = (_event: unknown, msg: string) => errors.push(msg)
    ipcMain.on('qa-failed', failure)
    const ses = session.fromPartition('qa-ui-'+lang)
    await ses.setProxy({mode:'direct'})
    ses.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*','ws://*/*','wss://*/*'] }, (details, callback) => {const cancel=!details.url.startsWith(origin+'/'); if(cancel)console.log('QA blocked a request',new URL(details.url).protocol); callback({cancel})})
    const width = lang === 'en' ? 1280 : 960
    win = new BrowserWindow({ show:false, width, height:760, webPreferences:{session:ses, sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false, preload:join(root,'ui-preload.cjs'), additionalArguments:['--qa-lang='+lang]} })
    const wc=win.webContents
    wc.on('render-process-gone',(_e,d)=>console.log('QA renderer gone',d.reason,d.exitCode)); wc.on('did-fail-load',(_e,c,d,u)=>console.log('QA load failure',c,d,u))
    wc.on('console-message', details => { if (details.level===3) errors.push(details.message) })
    assert.equal((await fetch(origin+'/settings.html')).status,200); await wc.loadURL('data:text/html,%3Ctitle%3EQA%3C/title%3E'); console.log('QA minimal renderer loaded'); await wc.loadURL(origin+'/settings.html')
    wc.send('qa-show',{ section:'features' })
    await until(async()=>!!await wc.executeJavaScript("document.body.classList.contains('on') && document.querySelectorAll('#scroll .toggle').length===6"))
    await sleep(380)
    const first = await wc.executeJavaScript("({title:document.querySelector('#heading').textContent,lang:document.documentElement.lang,names:[...document.querySelectorAll('#scroll .toggle')].map(e=>e.getAttribute('aria-label')),keys:[...document.querySelectorAll('#scroll .nm')].map(e=>e.textContent),panel:document.querySelector('#window').getBoundingClientRect().toJSON(),w:innerWidth,h:innerHeight})")
    assert.equal(first.title, tr('features.title')); assert.equal(first.lang,lang)
    assert.deepEqual(first.names,['claude','gpt','agent','translation','sync','chat'].map(id=>tr('features.'+id)))
    assert.equal(first.names.length,6); assert.ok(first.panel.left>=0 && first.panel.right<=first.w+1 && first.panel.top>=0 && first.panel.bottom<=first.h+1, JSON.stringify(first.panel))
    // Click through the real DOM, persist via the real Settings class in synthetic data.
    await wc.executeJavaScript("document.querySelectorAll('#scroll .toggle')[1].click()")
    await until(async()=>!settings.enabled('gpt'))
    assert.equal(new Settings().enabled('gpt'),false)
    await wc.executeJavaScript("document.querySelector('[data-r=search]').click()")
    await until(async()=>!!await wc.executeJavaScript("document.querySelector('#scroll .dd') && document.querySelector('#scroll .toggle')"))
    const search = await wc.executeJavaScript("({title:document.querySelector('#heading').textContent, labels:[...document.querySelectorAll('#scroll [aria-label]')].map(e=>e.getAttribute('aria-label'))})")
    assert.equal(search.title,tr('hotkey.group.find'))
    assert.ok(search.labels.includes(tr('sapp.searchFromAddressBar')) && search.labels.includes(tr('sapp.searchSuggestions')))
    await wc.executeJavaScript("document.querySelector('#scroll .toggle').click()")
    await until(async()=>settings.get().searchTips===true)
    assert.equal(new Settings().get().searchTips,true)
    await wc.executeJavaScript("document.querySelector('#scroll .dd .choice').click(); document.querySelectorAll('.dd-it')[1].click()")
    await until(async()=>settings.get().searchEngine==='duckduckgo')
    assert.equal(new Settings().get().searchEngine,'duckduckgo')
    await wc.executeJavaScript("document.querySelector('[data-r=features]').click()")
    await until(async()=>!!await wc.executeJavaScript("document.querySelectorAll('#scroll .toggle').length===6"))
    assert.equal(await wc.executeJavaScript("document.querySelectorAll('#scroll .toggle')[1].getAttribute('aria-pressed')"),'false')
    settings.set({ updates: false }); wc.send('qa-show',{ section:'o' })
    await until(async()=>!!await wc.executeJavaScript("document.querySelector('[data-r=o]')?.getAttribute('aria-current')==='true' && document.querySelector('#scroll .toggle')"))
    const updateText = tr('upd.disabled'), checkLabel = tr('upd.checkGo')
    assert.equal(await wc.executeJavaScript("document.querySelector('#scroll').innerText.includes("+JSON.stringify(updateText)+")"),true)
    assert.equal(await wc.executeJavaScript("[...document.querySelectorAll('#scroll button')].find(x=>x.textContent.trim()==="+JSON.stringify(checkLabel)+")?.disabled"),true)
    await wc.executeJavaScript("document.querySelector('#scroll .toggle').click()")
    await until(async()=>settings.get().updates===true && await wc.executeJavaScript("[...document.querySelectorAll('#scroll button')].find(x=>x.textContent.trim()==="+JSON.stringify(checkLabel)+")?.disabled===false"))
    await wc.executeJavaScript("document.querySelector('#scroll .toggle').click()")
    await until(async()=>settings.get().updates===false && await wc.executeJavaScript("document.querySelector('#scroll').innerText.includes("+JSON.stringify(updateText)+")"))
    console.log('PASS '+lang+' disabled update status and button, toggle re-renders state without a real request')

    await sleep(700)
    await wc.executeJavaScript('document.getAnimations().forEach(a=>{try{a.finish()}catch{}})')
    await sleep(120)
    const image=await wc.capturePage()
    if(!image.isEmpty())writeFileSync(join(root,'settings-'+lang+'.png'),image.toPNG())
    assert.deepEqual(errors,[])
    report.push({lang, result:'passed', width:first.w, height:first.h, controls:6, searchEngine:settings.get().searchEngine, screenshot:!image.isEmpty()})
    win.destroy(); win=null
    ipcMain.removeListener('qa-failed',failure)
  }
}
const timer=setTimeout(()=>{console.error('UI QA timeout');app.exit(1)},60000)
run().then(()=>{console.log('UI_QA '+JSON.stringify(report));clearTimeout(timer);server.closeAllConnections();server.close();app.exit(0)}).catch(e=>{console.error(e);clearTimeout(timer);server.closeAllConnections();server.close();if(win&&!win.isDestroyed())win.destroy();app.exit(1)})
