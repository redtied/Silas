import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, linkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Permissions } from '../src/main/permissions'
import { Profiles } from '../src/main/profiles'
import type { Session, WebContents } from 'electron'

function setup() {
  const dir=mkdtempSync(join(tmpdir(),'silas-permission-qa-'))
  process.env.SILAS_TEST_DIR=dir
  const profiles=new Profiles(), id=profiles.all()[0].id
  let check:(...args:any[])=>boolean=()=>false, request:(...args:any[])=>void=()=>{}
  const ses={setDevicePermissionHandler(){},setPermissionCheckHandler(fn:typeof check){check=fn},setPermissionRequestHandler(fn:typeof request){request=fn}} as unknown as Session
  let url='https://example.test/', attached=true, onDetach:()=>void=()=>{}
  const wc={getURL:()=>url,isDestroyed:()=>false,debugger:{isAttached:()=>attached,once:(_name:string,cb:()=>void)=>{onDetach=cb}}} as unknown as WebContents
  const p=new Permissions(profiles);p.connect(ses,id)
  let promptId=0;let media:string[]|undefined
  p.ask=(_wc,n,details)=>{promptId=n;media=details.media;return wc}
  const answers:boolean[]=[]
  return {dir,profiles,id,p,wc,ses,check:(permission:string,origin='https://example.test',details:unknown={})=>check(wc,permission,origin,details),workerCheck:(permission:string,origin:string,details:unknown={})=>check(null,permission,origin,details),request:(permission:string,details:unknown={requestingUrl:'https://example.test/'})=>request(wc,permission,(ok:boolean)=>answers.push(ok),details),answers,prompt:()=>({id:promptId,media}),setUrl:(v:string)=>{url=v},detach:()=>{attached=false;onDetach()}}
}
test('camera approval is never an implicit microphone approval',()=>{
  const x=setup()
  x.request('media',{requestingUrl:'https://example.test/',mediaTypes:['video']})
  assert.deepEqual(x.prompt().media,['video'])
  x.p.reply2(x.prompt().id,true,true,x.wc)
  assert.deepEqual(x.answers,[true])
  assert.equal(x.check('media','https://example.test',{mediaType:'video'}),true)
  assert.equal(x.check('media','https://example.test',{mediaType:'audio'}),false)
  assert.equal(x.check('media','https://example.test',{mediaType:'unknown'}),false)
  assert.equal(x.p.states(x.id,'https://example.test').camera,'granted')
  assert.equal(x.p.states(x.id,'https://example.test').microphone,'prompt')
  x.request('media',{requestingUrl:'https://example.test/',mediaTypes:['video','audio']})
  assert.deepEqual(x.prompt().media,['audio'])
  x.p.reply2(x.prompt().id,false,true,x.wc)
  assert.deepEqual(x.answers,[true,false])
  assert.equal(x.check('media','https://example.test',{mediaType:'video'}),true)
  assert.equal(x.check('media','https://example.test',{mediaType:'audio'}),false)
  assert.equal(x.p.states(x.id,'https://example.test').microphone,'denied')
})
test('legacy combined grant cannot authorize a camera or microphone automatically',()=>{
  const x=setup()
  const folder=join(x.dir,'profile-data',String(x.id));mkdirSync(folder,{recursive:true})
  writeFileSync(join(folder,'permissions.json'),JSON.stringify({'https://example.test':{media:'allow'},'https://denied.test':{media:'deny'}}))
  const p=new Permissions(x.profiles)
  assert.equal(p.states(x.id,'https://example.test').camera,'prompt')
  assert.equal(p.states(x.id,'https://example.test').microphone,'prompt')
  assert.equal(p.states(x.id,'https://denied.test').microphone,'denied')
})
test('unverified subframe, changed site and extension sensitivity do not inherit permissions',()=>{
  const x=setup()
  x.request('media',{isMainFrame:false,mediaTypes:['audio']})
  assert.deepEqual(x.answers,[false])
  x.request('clipboard-read',{requestingUrl:'https://foreign.test/',isMainFrame:false})
  assert.deepEqual(x.answers,[false,false])
  x.request('notifications',{requestingUrl:'https://example.test/'})
  const id=x.prompt().id
  x.setUrl('https://other.test/')
  x.p.reply2(id,true,true,x.wc)
  assert.deepEqual(x.answers,[false,false,false])
  assert.equal(x.p.states(x.id,'https://example.test').notifications,'prompt')
  const ext='chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/'
  x.setUrl(ext)
  x.request('geolocation',{requestingUrl:ext})
  x.request('clipboard-read',{requestingUrl:ext})
  x.request('display-capture',{requestingUrl:ext})
  assert.deepEqual(x.answers.slice(-3),[false,false,false])
  assert.equal(x.check('geolocation',ext,{requestingUrl:ext}),false)
  assert.equal(x.check('clipboard-read',ext,{requestingUrl:ext}),false)
  // Ordinary extension service-worker/storage checks are unaffected.
  assert.equal(x.check('background-sync',ext,{requestingUrl:ext}),true)
})
test("geolocation is denied even when legacy proxy-location settings are present",()=>{
  const x=setup()
  const p=x.profiles.find(x.id)!
  p.geoByCountry=true
  p.proxy={type:"http",host:"proxy.example.test",port:8080}
  p.proxyGeo={ip:"192.0.2.2",country:"Synthetic",countryCode:"ZZ",city:"test",tz:"UTC",lat:10,lon:20,ms:1,at:0}
  x.request("geolocation",{requestingUrl:"https://example.test/"})
  assert.deepEqual(x.answers,[false])
  assert.equal(x.check("geolocation"),false)
  assert.equal(x.p.states(x.id,"https://example.test",x.wc).geolocation,"denied")
})

test('wallet consent is explicit, origin-bound and never persisted as a device grant',async()=>{
  const x=setup()
  const waiting=x.p.requestWalletConsent(x.id,'https://example.test',x.wc)
  x.p.reply2(x.prompt().id,true,true,x.wc)
  assert.equal(await waiting,true)
  assert.deepEqual(x.p.list(x.id),[])
  const other=x.p.requestWalletConsent(x.id,'https://foreign.test',x.wc)
  assert.equal(await other,false)
})

test('extension Web permissions are narrowly allowlisted, and extension origin identity must match',()=>{
  const x=setup()
  try {
    const ext='chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', other='chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    x.setUrl(ext+'/index.html')
    const denied=['unknown','local-fonts','sensors','local-network','local-network-access','loopback-network','deprecated-sync-clipboard-read','geolocation-approximate','window-management','captured-surface-control','keyboardLock','automatic-fullscreen','smart-card','nfc','openExternal','storage-access','top-level-storage-access','notifications','display-capture','media','usb']
    for (const permission of denied) {
      assert.equal(x.check(permission,ext,{requestingUrl:ext+'/index.html',securityOrigin:ext}),false,permission)
      x.request(permission,{requestingUrl:ext+'/index.html',securityOrigin:ext})
      assert.equal(x.answers.at(-1),false,permission)
    }
    for (const permission of ['background-sync','clipboard-sanitized-write','persistent-storage']) {
      assert.equal(x.check(permission,ext,{requestingUrl:ext+'/index.html',securityOrigin:ext,embeddingOrigin:ext}),true,permission)
      assert.equal(x.workerCheck(permission,ext,{securityOrigin:ext}),true,permission)
      x.request(permission,{requestingUrl:ext+'/index.html',securityOrigin:ext,embeddingOrigin:ext})
      assert.equal(x.answers.at(-1),true,permission)
      assert.equal(x.check(permission,other,{requestingUrl:ext+'/index.html'}),false)
      assert.equal(x.check(permission,ext,{requestingUrl:ext+'/index.html',securityOrigin:other}),false)
      assert.equal(x.check(permission,ext,{requestingUrl:ext+'/index.html',embeddingOrigin:other}),false)
      assert.equal(x.workerCheck(permission,ext,{securityOrigin:other}),false)
      assert.equal(x.workerCheck(permission,'chrome-extension://not-a-valid-id',{}),false)
      x.request(permission,{requestingUrl:other+'/index.html',securityOrigin:other})
      assert.equal(x.answers.at(-1),false)
    }
    x.setUrl('https://example.test/')
    assert.equal(x.check('background-sync',ext,{requestingUrl:ext+'/frame.html',isMainFrame:false}),false)
  } finally { rmSync(x.dir,{recursive:true,force:true}) }
})

test('revoking either requested media permission cancels bundled pending approval, including prior grant',()=>{
  const x=setup()
  try {
    x.request('media',{requestingUrl:'https://example.test/',mediaTypes:['video']})
    x.p.reply2(x.prompt().id,true,true,x.wc)
    assert.deepEqual(x.answers,[true])
    x.request('media',{requestingUrl:'https://example.test/',mediaTypes:['video','audio']})
    const pending=x.prompt().id
    assert.deepEqual(x.prompt().media,['audio'])
    x.p.revoke(x.id,'https://example.test','camera')
    assert.deepEqual(x.answers,[true,false])
    x.p.reply2(pending,true,true,x.wc)
    assert.deepEqual(x.answers,[true,false])
    assert.equal(x.check('media','https://example.test',{mediaType:'video'}),false)
    assert.equal(x.check('media','https://example.test',{mediaType:'audio'}),false)
    x.request('media',{requestingUrl:'https://example.test/',mediaTypes:['audio','video']})
    const ungranted=x.prompt().id
    x.p.revoke(x.id,'https://example.test','microphone')
    assert.deepEqual(x.answers,[true,false,false])
    x.p.reply2(ungranted,true,true,x.wc)
    assert.deepEqual(x.answers,[true,false,false])
    assert.deepEqual(x.p.list(x.id),[])
  } finally { rmSync(x.dir,{recursive:true,force:true}) }
})

test('permission JSON refuses linked directories and non-owned file aliases',()=>{
  const x=setup()
  const outside=join(x.dir,'outside'), root=join(x.dir,'profile-data'), folder=join(root,String(x.id))
  const outsideFile=join(outside,'permissions.json'), data=JSON.stringify({'https://example.test':{camera:'allow'}})
  try {
    mkdirSync(outside);mkdirSync(root,{recursive:true});writeFileSync(outsideFile,data)
    symlinkSync(outside,folder,'junction')
    assert.equal(x.check('media','https://example.test',{mediaType:'video'}),false)
    x.request('media',{requestingUrl:'https://example.test/',mediaTypes:['audio']})
    x.p.reply2(x.prompt().id,true,true,x.wc)
    assert.deepEqual(x.answers,[true]) // explicit session consent still works; it is not persisted outside the profile
    assert.equal(readFileSync(outsideFile,'utf8'),data)
    rmSync(folder,{force:true});mkdirSync(folder)
    const file=join(folder,'permissions.json');linkSync(outsideFile,file)
    const p=new Permissions(x.profiles)
    assert.equal(p.states(x.id,'https://example.test').camera,'prompt')
    p.ask=x.p.ask; p.connect(x.ses,x.id)
    x.request('media',{requestingUrl:'https://example.test/',mediaTypes:['audio']})
    p.reply2(x.prompt().id,true,true,x.wc)
    assert.deepEqual(x.answers,[true,true])
    assert.equal(readFileSync(outsideFile,'utf8'),data)
    assert.equal(existsSync(file),true)
  } finally { rmSync(x.dir,{recursive:true,force:true}) }
})

test('remembered permissions reject explicit opaque, empty and foreign embedding origins',()=>{
  const x=setup()
  const origin='https://example.test', requestingUrl=origin+'/page'
  try {
    x.request('notifications',{requestingUrl,isMainFrame:true})
    x.p.reply2(x.prompt().id,true,true,x.wc)
    assert.deepEqual(x.answers,[true])
    assert.equal(x.check('notifications',origin,{requestingUrl,embeddingOrigin:origin,isMainFrame:true}),true)
    assert.equal(x.check('notifications',origin,{requestingUrl,embeddingOrigin:origin,isMainFrame:false}),true)
    // Electron 45.8.2 worker checks have no WebContents, and supply their
    // own verified origin as embeddingOrigin. Preserve that existing grant.
    assert.equal(x.workerCheck('notifications',origin,{embeddingOrigin:origin,isMainFrame:false}),true)
    assert.equal(x.workerCheck('notifications',origin,{isMainFrame:false}),true)
    assert.equal(x.workerCheck('notifications',origin,{requestingUrl,isMainFrame:false}),false,'document without any top origin is not a worker check')
    assert.equal(x.workerCheck('notifications',origin,{requestingUrl,embeddingOrigin:origin,isMainFrame:false}),true,'verified embedded requester retains same-origin decision')
    for (const embeddingOrigin of ['', 'null', 'about:blank', 'file:///local', 'not-an-origin', 'https://other.test']) {
      const details={requestingUrl,embeddingOrigin,isMainFrame:false}
      assert.equal(x.check('notifications',origin,details),false,'document embedding: '+embeddingOrigin)
      assert.equal(x.workerCheck('notifications',origin,{embeddingOrigin,isMainFrame:false}),false,'contextless embedding: '+embeddingOrigin)
      x.request('notifications',details)
      assert.equal(x.answers.at(-1),false,'request handler: '+embeddingOrigin)
      assert.equal(x.check('fullscreen',origin,details),false,'unverifiable context cannot use automatic allowlist')
    }
    assert.equal(x.p.list(x.id).length,1,'remembered grant itself remains unchanged')
    assert.equal(x.check('notifications',origin,{requestingUrl,embeddingOrigin:origin,isMainFrame:true}),true)
  } finally { rmSync(x.dir,{recursive:true,force:true}) }
})

test('actual WebContents with opaque or contradictory top URL cannot inherit or report a saved grant',()=>{
  const x=setup()
  const origin='https://example.test', requestingUrl=origin+'/page'
  try {
    x.request('notifications',{requestingUrl,isMainFrame:true})
    x.p.reply2(x.prompt().id,true,true,x.wc)
    assert.deepEqual(x.answers,[true])
    assert.equal(x.p.states(x.id,origin,x.wc).notifications,'granted')
    assert.equal(x.p.states(x.id,origin).notifications,'granted','no WebContents means management query')
    for (const top of ['', 'null', 'about:blank', 'data:text/html,synthetic', 'file:///local', 'https://other.test/']) {
      x.setUrl(top)
      for (const details of [{requestingUrl,isMainFrame:false},{requestingUrl,embeddingOrigin:origin,isMainFrame:false}]) {
        assert.equal(x.check('notifications',origin,details),false,'top: '+top)
        x.request('notifications',details)
        assert.equal(x.answers.at(-1),false,'request handler top: '+top)
      }
      assert.equal(x.p.states(x.id,origin,x.wc).notifications,'denied')
    }
    x.setUrl(origin+'/returned')
    assert.equal(x.check('notifications',origin,{requestingUrl,embeddingOrigin:origin,isMainFrame:true}),true)
  } finally { rmSync(x.dir,{recursive:true,force:true}) }
})

test('extension worker allowlist preserves matching origin but rejects explicit invalid embedding',()=>{
  const x=setup()
  const origin='chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  try {
    for (const permission of ['background-sync','clipboard-sanitized-write','persistent-storage']) {
      assert.equal(x.workerCheck(permission,origin,{securityOrigin:origin,embeddingOrigin:origin,isMainFrame:false}),true)
      assert.equal(x.workerCheck(permission,origin,{securityOrigin:origin,isMainFrame:false}),true)
      for (const embeddingOrigin of ['', 'null', 'about:blank', 'https://other.test']) {
        assert.equal(x.workerCheck(permission,origin,{securityOrigin:origin,embeddingOrigin,isMainFrame:false}),false,permission+' embedding: '+embeddingOrigin)
      }
    }
  } finally { rmSync(x.dir,{recursive:true,force:true}) }
})

test('explicit opaque requesting origin cannot borrow a remembered site or extension grant',()=>{
  const x=setup()
  const origin='https://example.test', requestingUrl=origin+'/page'
  const details={requestingUrl,embeddingOrigin:origin,isMainFrame:false}
  try {
    // The native request callback does not have a separate requestingOrigin
    // argument. A valid main-frame request must still be able to ask and retain
    // consent, and a later same-origin request may use that consent.
    x.request('notifications',{requestingUrl,isMainFrame:true})
    x.p.reply2(x.prompt().id,true,true,x.wc)
    const prompt=x.prompt().id
    x.request('notifications',{requestingUrl,isMainFrame:true})
    assert.deepEqual(x.answers,[true,true])
    assert.equal(x.prompt().id,prompt)
    assert.equal(x.check('notifications',origin,details),true)
    assert.equal(x.check('notifications',origin,{...details,securityOrigin:origin}),true)
    assert.equal(x.workerCheck('notifications',origin,{embeddingOrigin:origin,isMainFrame:false}),true)
    // An opaque document can retain its original HTTP URL even though
    // Chromium supplies an empty requestingOrigin. Its URL is not consent.
    for(const opaque of ['', 'null', 'about:blank', 'data:text/html,synthetic']) {
      assert.equal(x.check('notifications',opaque,details),false,'requesting origin: '+opaque)
      assert.equal(x.workerCheck('notifications',opaque,{...details}),false,'contextless requesting origin: '+opaque)
      assert.equal(x.check('notifications',origin,{...details,securityOrigin:opaque}),false,'explicit security origin: '+opaque)
      x.request('notifications',{...details,securityOrigin:opaque})
      assert.equal(x.answers.at(-1),false,'request callback explicitly supplies an invalid security origin')
    }
    assert.equal(x.check('notifications',origin,{...details,securityOrigin:origin}),true)
    assert.equal(x.p.list(x.id).length,1)
    const extension='chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    x.setUrl(extension+'/index.html')
    const extensionDetails={requestingUrl:extension+'/index.html',embeddingOrigin:extension,isMainFrame:false}
    assert.equal(x.check('background-sync',extension,extensionDetails),true)
    assert.equal(x.workerCheck('background-sync',extension,{embeddingOrigin:extension,isMainFrame:false}),true)
    assert.equal(x.check('background-sync','',extensionDetails),false)
    assert.equal(x.check('background-sync',extension,{...extensionDetails,securityOrigin:''}),false)
    x.request('background-sync',{...extensionDetails,isMainFrame:true})
    assert.equal(x.answers.at(-1),true,'native extension request remains valid without check-origin argument')
  } finally { rmSync(x.dir,{recursive:true,force:true}) }
})
