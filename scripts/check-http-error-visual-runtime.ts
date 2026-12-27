// Local-only native component QA. This uses the production isolated-world DOM
// predicate and Chromium navigation events, not a live site or signed-in app.
import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { EMPTY_HTTP_BODY, isHttpErrorStatus } from '../src/main/http-error'

app.setPath('userData', mkdtempSync(join(tmpdir(), 'silas-http-visual-qa-')))
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
const image = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="100"><rect width="320" height="100" fill="navy"/><text x="20" y="55" fill="white" font-size="24">Site error message</text></svg>')
const style = `min-height:200px;background-image:url(data:image/svg+xml,${image});background-repeat:no-repeat`
let retryHits = 0
const server = createServer((q, r) => {
  const url = q.url, plain = url === '/plain-empty' || url === '/plain-error'
  if (url === '/error.css') { r.writeHead(200, {'content-type':'text/css'}); r.end('body::before { content: "Site error text"; display:block; color:white; background:navy; padding:20px }'); return }
  let status = url === '/blank200' || url === '/parent' ? 200 : 468
  let body = '<!doctype html><html><body></body></html>'
  if (url === '/visual-body') body = `<!doctype html><html><body style="${style}"></body></html>`
  else if (url === '/visual-root') body = `<!doctype html><html style="${style}"><body></body></html>`
  else if (url === '/legacy-background') body = `<!doctype html><html><body background="data:image/svg+xml,${image}"></body></html>`
  else if (url === '/stylesheet-spaces' || url === '/stylesheet-tokens') body = `<!doctype html><html><head><link rel="${url === '/stylesheet-spaces' ? ' stylesheet ' : 'stylesheet author'}" href="/error.css"></head><body></body></html>`
  else if (url === '/site-error') body = '<!doctype html><h1>Server error</h1>'
  else if (url === '/active-error') body = '<!doctype html><script>void 0</script>'
  else if (url === '/malformed-empty') body = '<!doctype html><body'
  else if (url === '/plain-empty' || url === '/zero') body = ''
  else if (url === '/plain-error') body = 'Server refusal'
  else if (url === '/parent') body = '<!doctype html><h1>Parent page</h1><iframe src="/zero"></iframe>'
  else if (url === '/retry') { retryHits++; if(retryHits > 1) { status = 200; body = '<!doctype html><p>Recovered</p>' } }
  r.writeHead(status, {'content-type':plain?'text/plain':'text/html','cache-control':'no-store'})
  r.end(body)
})
const timer = setTimeout(()=> { console.error('TIMEOUT'); app.exit(1) }, 30_000)
async function run() {
  await app.whenReady()
  await new Promise<void>((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)})
  const addr = server.address(); assert.ok(addr && typeof addr !== 'string')
  const origin = `http://127.0.0.1:${addr.port}`
  const ses = session.fromPartition('http-error-visual-qa')
  // Never send a renderer request outside this local fixture.
  ses.webRequest.onBeforeRequest({urls:['<all_urls>']},(d,cb)=>cb({cancel:!d.url.startsWith(origin+'/')&&!d.url.startsWith('data:')}))
  ses.setPermissionRequestHandler((_wc,_p,cb)=>cb(false))
  ses.setPermissionCheckHandler(()=>false)
  const win = new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false}})
  try {
    let status = 0
    win.webContents.on('did-navigate',(_e,_url,code)=>{status=code})
    async function check(path:string, expectedStatus:number, empty:boolean) {
      await win.loadURL(origin+path)
      assert.equal(status,expectedStatus,path+' main-frame status')
      assert.equal(await win.webContents.executeJavaScriptInIsolatedWorld(1002,[{code:EMPTY_HTTP_BODY}]),empty,path+' body classification')
    }
    await check('/visual-body',468,false)
    const visual=await win.webContents.executeJavaScript('({background:getComputedStyle(document.body).backgroundImage!=="none",height:document.body.getBoundingClientRect().height,children:document.body.childElementCount})')
    assert.deepEqual(visual,{background:true,height:200,children:0},'actual visible synthetic artwork')
    await check('/visual-root',468,false)
    await check('/legacy-background',468,false)
    for (const path of ['/stylesheet-spaces','/stylesheet-tokens']) {
      await check(path,468,false)
      const css = await win.webContents.executeJavaScript(`({ sheets:document.styleSheets.length, content:getComputedStyle(document.body,'::before').content, visible:document.body.getBoundingClientRect().height>0, children:document.body.childElementCount })`)
      assert.deepEqual(css,{sheets:1,content:'"Site error text"',visible:true,children:0},path+' actual site-owned visible content')
    }
    for (const path of ['/zero','/empty','/malformed-empty','/plain-empty']) await check(path,468,true)
    for (const path of ['/site-error','/plain-error','/active-error']) await check(path,468,false)
    await check('/blank200',200,true); assert.equal(isHttpErrorStatus(status),false)
    await check('/parent',200,false); assert.equal(isHttpErrorStatus(status),false)
    await check('/retry',468,true); await check('/retry',200,false); assert.equal(retryHits,2)
    console.log('PASS native local HTTP: 5 visual errors preserved; 4 empty cases; 3 site-owned content cases; blank success, main-frame/subframe separation, explicit retry recovery')
  } finally {win.destroy();server.close()}
}
run().then(()=>{clearTimeout(timer);app.exit(0)},e=>{clearTimeout(timer);console.error(e);server.close();app.exit(1)})
