import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Profiles } from '../src/main/profiles'
import { Permissions } from '../src/main/permissions'
import { SessionObj } from '../src/main/session-store'

const dir = mkdtempSync(join(tmpdir(), 'silas-profile-runtime-'))
app.setPath('userData', dir)
const defaults = { mode: 'privacy' as const, syncZone: true, syncLanguage: true, geoByCountry: true, hideWebrtc: true, clientHints: true }
const server = createServer((req, res) => {
  if (req.url === '/sw.js') {
    res.setHeader('content-type', 'text/javascript')
    res.end("self.addEventListener('install', e => e.waitUntil(caches.open('private-worker-qa').then(c => c.put('/qa', new Response('synthetic private data')))));")
  } else {
    res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Silas isolated local QA</title>')
  }
})
async function run() {
  await app.whenReady()
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('HTTP listener unavailable')
  const url = 'http://127.0.0.1:' + addr.port
  let profiles = new Profiles()
  const a = profiles.all()[0].id, b = profiles.create('Second', defaults).id
  const p = new Permissions(profiles)
  p.ask = (wc, id) => { setImmediate(() => p.reply2(id, true, true, wc)); return wc }
  const wins: BrowserWindow[] = []
  async function open(id: number) {
    const partition = 'persist:profile-' + id
    const ses = session.fromPartition(partition)
    p.connect(ses, id)
    const w = new BrowserWindow({ show: false, webPreferences: { partition, sandbox: true, nodeIntegration: false, contextIsolation: true } })
    wins.push(w)
    await w.loadURL(url)
    return w
  }
  const wa = await open(a)
  const wb = await open(b)
  const write = await wa.webContents.executeJavaScript(`(async () => {
    document.cookie = 'silas_qa=profile-a; path=/; max-age=86400';
    localStorage.setItem('silas_qa', 'profile-a');
    const req = indexedDB.open('silas-qa-db', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('secrets');
    const db = await new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = no; });
    const txn = db.transaction('secrets','readwrite'); txn.objectStore('secrets').put('profile-a','key');
    await new Promise((ok,no)=>{txn.oncomplete=ok;txn.onerror=no}); db.close();
    const cache = await caches.open('private-page-qa'); await cache.put('/qa',new Response('profile-a'));
    await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
    return {cookie: document.cookie, local: localStorage.getItem('silas_qa'), db: (await indexedDB.databases()).map(x=>x.name), caches: await caches.keys(), sw: (await navigator.serviceWorker.getRegistrations()).length};
  })()`)
  assert.match(write.cookie, /silas_qa=profile-a/)
  assert.equal(write.local,'profile-a')
  assert.deepEqual(write.db,['silas-qa-db'])
  assert.deepEqual(write.caches.sort(),['private-page-qa','private-worker-qa'])
  assert.equal(write.sw,1)
  const empty = await wb.webContents.executeJavaScript(`(async () => ({cookie: document.cookie, local: localStorage.getItem('silas_qa'), db: await indexedDB.databases(), caches:await caches.keys(), sw:(await navigator.serviceWorker.getRegistrations()).length}))()`)
  assert.deepEqual(empty,{cookie:'',local:null,db:[],caches:[],sw:0})
  console.log('PASS real Chromium: cookies/localStorage/IndexedDB/page & worker CacheStorage/service-worker registration isolated')
  const permissionA = await wa.webContents.executeJavaScript('Notification.requestPermission()', true)
  assert.equal(permissionA, 'granted')
  assert.equal((await p.list(a)).some(x => x.permission === 'notifications' && x.decision === 'allow'), true)
  assert.deepEqual(p.list(b), [])
  assert.equal(await wb.webContents.executeJavaScript('Notification.permission'), 'denied')
  console.log('PASS actual notification permission remains per profile')
  wb.destroy()
  const s = session.fromPartition('persist:profile-' + b)
  await s.clearStorageData(); await s.clearCache()
  assert.equal(profiles.deleteIt(b), true)
  p.forgetProfile(b)
  profiles = new Profiles()
  const c = profiles.create('After deletion', defaults).id
  assert.ok(c > b)
  console.log('PASS real session-associated profile ID cannot be reused after reload')
  profiles.markOneTime(c)
  const memory = new SessionObj()
  memory.shouldKeep = id => { const p = profiles.find(id); return !!p && !p.oneTime }
  memory.rememberTabs({ [a]: { urls: [url], active: 0 }, [c]: { urls: [url + '/private'], active: 0 } })
  memory.rememberProfileOnClose(c, [{ url: url + '/private', title: 'temporary', x: 0, y: 0 }], 0)
  memory.rememberWindows([{ profileNumber: c, x: 0, y: 0, width: 900, height: 600, maximized: false }])
  memory.writeNow()
  const saved = JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8'))
  assert.deepEqual(saved.profiles, { [a]: { urls: [url], active: 0 } })
  assert.deepEqual(saved.windows, [])
  console.log('PASS temporary profile session URLs and window records are not persisted')
  for (const w of wins) if (!w.isDestroyed()) w.destroy()
}
const timeout = setTimeout(()=> { console.error('TIMEOUT'); app.exit(1) }, 90_000)
run().then(()=>{ clearTimeout(timeout);server.close();app.exit(0) }, e=>{clearTimeout(timeout);server.close();console.error(e);app.exit(1)})
