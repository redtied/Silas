import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowStrictRequest, allowStrictSubframe, originForIsolation, STRICT_DOCUMENT_CSP } from '../src/main/strict-isolation'
import { attachGuardedFilter, setStrictProfileGuard, strictProfileEnabled, configureProfileRoute } from '../src/main/proxy-routing'
import { setPrivacyResponsePolicy } from '../src/main/privacy-policy'
import { profileForArchive } from '../src/main/restore-core'
import {workerPrivacyPreferences,workerPrivacyRestartRequired} from '../src/main/worker-privacy'

const own='https://site.test', foreign='https://other.test'
const wc={getURL:()=>own+'/page',isDestroyed:()=>false} as Electron.WebContents
test('strict mode allows same-origin resources and top-level travel, not foreign contexts',()=>{
  const base={resourceType:'xhr',initiatorOrigin:own,webContents:wc}
  assert.equal(allowStrictRequest({...base,url:own+'/data'}),true)
  assert.equal(allowStrictRequest({...base,url:foreign+'/data'}),false)
  assert.equal(allowStrictRequest({...base,url:'https://site.test:8443/data'}),false)
  assert.equal(allowStrictRequest({...base,url:own+'/data',initiatorOrigin:foreign}),false)
  assert.equal(allowStrictRequest({...base,url:own+'/data',initiatorOrigin:'null'}),false)
  assert.equal(allowStrictRequest({resourceType:'other',url:own+'/worker',initiatorOrigin:own}),true)
  assert.equal(allowStrictRequest({resourceType:'other',url:own+'/unknown'}),false)
  assert.equal(allowStrictRequest({...base,url:foreign+'/iframe',resourceType:'subFrame'}),false)
  assert.equal(allowStrictRequest({...base,url:foreign+'/page',resourceType:'mainFrame'}),true)
  assert.equal(allowStrictRequest({...base,url:own+'/ping',resourceType:'ping'}),false)
  assert.equal(allowStrictSubframe(own+'/embed',own),true)
  assert.equal(allowStrictSubframe(foreign+'/embed',own),false)
  assert.equal(allowStrictSubframe('blob:'+foreign+'/id',own),false)
  assert.equal(originForIsolation('wss://site.test/socket'),own)
  assert.equal(originForIsolation('blob:null/id'),undefined)
})
test('strict guard composes with route gate and existing blocker and resets on toggle',async()=>{
  let listener:(...args:any[])=>void=()=>{}
  const ses={webRequest:{onBeforeRequest:(_:unknown,fn:typeof listener)=>{listener=fn}},closeAllConnections:async()=>{},
    setProxy:async()=>{},resolveProxy:async()=>'DIRECT'} as unknown as Electron.Session
  const check=(url:string)=>{let response:any;listener({url,resourceType:'xhr',initiatorOrigin:own,webContents:wc},(r:unknown)=>response=r);return response}
  attachGuardedFilter(ses,(d,cb)=>cb({cancel:d.url.endsWith('/ad')}))
  const owner={}
  await configureProfileRoute(ses,null,true,owner)
  assert.equal(strictProfileEnabled(ses),false)
  assert.equal(check(foreign+'/resource').cancel,false)
  setStrictProfileGuard(ses,true)
  assert.equal(check(foreign+'/resource').cancel,true)
  assert.equal(check(own+'/resource').cancel,false)
  assert.equal(check(own+'/ad').cancel,true)
  const pending=configureProfileRoute(ses,null,false,owner)
  assert.equal(check(own+'/resource').cancel,true)
  await pending
  setStrictProfileGuard(ses,false)
  assert.equal(check(own+'/resource').cancel,true)
  await configureProfileRoute(ses,null,true,owner)
  assert.equal(check(foreign+'/resource').cancel,false)
})
test('strict CSP intersects existing restrictions and does not change standard Privacy mode',()=>{
  let headerFn:(...args:any[])=>void=()=>{}
  const ses={webRequest:{onBeforeRequest:()=>{},onBeforeSendHeaders:()=>{},onHeadersReceived:(_:unknown,fn:typeof headerFn)=>{headerFn=fn}}} as unknown as Electron.Session
  const get=()=>{let response:any;headerFn({resourceType:'mainFrame',responseHeaders:{'content-security-policy':["script-src 'none'"],'Set-Cookie':['ordinary=1']}},(r:unknown)=>response=r);return response.responseHeaders}
  setPrivacyResponsePolicy(ses,true,false)
  assert.deepEqual(get()['content-security-policy'],["script-src 'none'"])
  setPrivacyResponsePolicy(ses,true,true)
  assert.deepEqual(get()['Content-Security-Policy'],["script-src 'none'",STRICT_DOCUMENT_CSP])
  assert.deepEqual(get()['Set-Cookie'],['ordinary=1'])
  assert.deepEqual(get()['Referrer-Policy'],['no-referrer'])
  setPrivacyResponsePolicy(ses,false,true)
  assert.equal(strictProfileEnabled(ses),false)
  assert.deepEqual(get()['content-security-policy'],["script-src 'none'"])
})
test('backup preserves explicit strict Privacy option only',()=>{
  assert.equal(profileForArchive({id:1,mode:'privacy',strictIsolation:true},false).strictIsolation,true)
  for(const p of [{mode:'privacy',strictIsolation:'true'},{mode:'profiles',strictIsolation:true},{mode:'privacy'}]){
    assert.equal(profileForArchive(p,false).strictIsolation,undefined)
  }
})

test('native SharedWorker preference denies only on explicit Privacy or strict option, including backup',()=>{
 assert.deepEqual(workerPrivacyPreferences({mode:'privacy'}),{})
 assert.deepEqual(workerPrivacyPreferences({mode:'privacy',blockSharedWorker:true}),{disableBlinkFeatures:'SharedWorker'})
 assert.deepEqual(workerPrivacyPreferences({mode:'privacy',strictIsolation:true}),{disableBlinkFeatures:'SharedWorker'})
 assert.deepEqual(workerPrivacyPreferences({mode:'profiles',blockSharedWorker:true,strictIsolation:true}),{})
 assert.equal(profileForArchive({id:1,mode:'privacy',blockSharedWorker:true},false).blockSharedWorker,true)
 assert.equal(profileForArchive({id:1,mode:'profiles',blockSharedWorker:true},true).blockSharedWorker,undefined)
})

test('native Worker preference is pinned per profile until process restart',()=>{
 const ordinary={id:10001,mode:'privacy' as const};const strict={id:10002,mode:'privacy' as const,strictIsolation:true}
 assert.deepEqual(workerPrivacyPreferences(ordinary),{});assert.deepEqual(workerPrivacyPreferences(strict),{disableBlinkFeatures:'SharedWorker'})
 assert.equal(workerPrivacyRestartRequired({...ordinary,blockSharedWorker:true}),true)
 assert.deepEqual(workerPrivacyPreferences({...ordinary,blockSharedWorker:true}),{})
 assert.equal(workerPrivacyRestartRequired({...strict,strictIsolation:false}),true)
 assert.deepEqual(workerPrivacyPreferences({...strict,strictIsolation:false}),{disableBlinkFeatures:'SharedWorker'})
 assert.equal(workerPrivacyRestartRequired(ordinary),false);assert.equal(workerPrivacyRestartRequired(strict),false)
})
