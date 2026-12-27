import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveProfileDiagnostic, diagnosticRouteIdentity, batchDirectDiagnostic, captureDiagnosticCurrent } from '../src/main/proxy-routing'
import type { Proxy } from '../src/shared/ipc'

const http: Proxy = {type:'http',host:'proxy.example.test',port:8080,login:'synthetic',libraryId:7}
const socks: Proxy = {type:'socks5',host:'proxy.example.test',port:1080}
const vpn: Proxy = {type:'vpn',host:'127.0.0.1',port:0,vpn:'synthetic'}

test('saved-profile diagnostic loads the trusted exact protected route, not a missing or supplied draft',()=>{
 for (const proxy of [http,socks,vpn]) {
  const find=(id:number)=>id===5?{id,proxy}:undefined
  const input={intent:'saved-profile',profileId:5,expectedProxy:{...proxy}}
  const result=resolveProfileDiagnostic(input,find)
  assert.deepEqual(result?.proxy,proxy);assert.equal(result?.direct,undefined)
  assert.notEqual(result?.proxy,proxy)
  assert.equal(result?.routeIdentity,diagnosticRouteIdentity(proxy))
  assert.equal(resolveProfileDiagnostic({...input,proxy:null,pass:'synthetic'},find)?.pass,undefined)
  assert.deepEqual(resolveProfileDiagnostic({...input,proxy:null},find)?.proxy,proxy)
  assert.equal(resolveProfileDiagnostic({profileId:5},find),null,'legacy missing-proxy diagnostic must not direct')
  assert.equal(resolveProfileDiagnostic({...input,expectedProxy:null,direct:'ip-only'},find),null)
  assert.equal(resolveProfileDiagnostic({...input,profileId:7},find),null)
  assert.equal(resolveProfileDiagnostic({...input,direct:'ip-only'},find),null)
 }
})

test('stale saved route, stale draft, malformed route and missing profile fail closed',()=>{
 const find=(id:number)=>id===5?{id,proxy:http}:undefined
 for(const expected of [null,{...http,login:'other'},{...http,libraryId:8},{...http,host:'other.test'},{...http,port:8081},socks,vpn]) {
  assert.equal(resolveProfileDiagnostic({intent:'saved-profile',profileId:5,expectedProxy:expected},find),null)
  assert.equal(resolveProfileDiagnostic({intent:'draft',profileId:5,expectedProxy:expected,proxy:null,direct:'ip-only'},find),null)
 }
 for(const id of [undefined,0,-1,'5',5.5,NaN]) assert.equal(resolveProfileDiagnostic({intent:'saved-profile',profileId:id,expectedProxy:http},find),null)
 for(const proxy of [undefined,{type:'socks5',host:'',port:0},{...http,libraryId:0},{...http,login:1},{type:'vpn',vpn:''}]) {
  assert.equal(resolveProfileDiagnostic({intent:'draft',profileId:5,expectedProxy:http,proxy,direct:'ip-only'},find),null)
 }
 assert.equal(resolveProfileDiagnostic({intent:'draft',profileId:5,expectedProxy:http},find),null)
 assert.equal(resolveProfileDiagnostic({intent:'saved-profile',profileId:5},find),null)
})

test('direct check requires intended positive opt-in and draft remains distinct from saved profile',()=>{
 const protectedFind=(id:number)=>id===5?{id,proxy:http}:undefined
 const directFind=(id:number)=>id===5?{id}:undefined
 const saved={intent:'saved-profile',profileId:5,expectedProxy:null}
 assert.equal(resolveProfileDiagnostic(saved,directFind),null)
 assert.equal(resolveProfileDiagnostic({...saved,direct:'with-dnsbl'},directFind),null)
 const direct=resolveProfileDiagnostic({...saved,direct:'ip-only'},directFind)
 assert.equal(direct?.direct,'ip-only');assert.equal(direct?.proxy,undefined)
 const draft={intent:'draft',profileId:5,expectedProxy:http,proxy:null}
 assert.equal(resolveProfileDiagnostic(draft,protectedFind),null)
 for(const mode of ['ip-only','with-dnsbl']) {
  const positive=resolveProfileDiagnostic({...draft,direct:mode},protectedFind)
  assert.equal(positive?.direct,mode);assert.equal(positive?.savedIdentity,diagnosticRouteIdentity(http))
  assert.equal(positive?.routeIdentity,'direct')
  assert.equal(positive?.proxy,undefined)
 }
 const other=resolveProfileDiagnostic({intent:'draft',profileId:5,expectedProxy:http,proxy:socks,pass:'synthetic'},protectedFind)
 assert.deepEqual(other?.proxy,socks);assert.equal(other?.pass,'synthetic')
 assert.equal(other?.routeIdentity,diagnosticRouteIdentity(socks));assert.notEqual(other?.routeIdentity,other?.savedIdentity)
 assert.equal(batchDirectDiagnostic(5,[6,7]),undefined)
 assert.equal(batchDirectDiagnostic(5,['5']),undefined)
 assert.equal(batchDirectDiagnostic(5,undefined),undefined)
 assert.equal(batchDirectDiagnostic(5,[5]),'ip-only')
})

 test('draft empty credential remains explicit and current guard rejects stale route/profile replacement',()=>{
 let profile:{id:number;proxy:Proxy}|undefined={id:5,proxy:{...http}}
 const find=(id:number)=>id===5?profile:undefined
 const input={intent:'draft',profileId:5,expectedProxy:http,proxy:http,pass:''}
 assert.equal(resolveProfileDiagnostic(input,find)?.pass,'')
 const current=captureDiagnosticCurrent(5,find); assert.equal(current(),true)
 const old=profile!.proxy;profile!.proxy={...http};assert.equal(current(),false)
 const guard=captureDiagnosticCurrent(5,find);profile!.proxy=old;assert.equal(guard(),false)
 const latest=captureDiagnosticCurrent(5,find);profile!.proxy.port=8081;assert.equal(latest(),false)
 const removed=captureDiagnosticCurrent(5,find);profile=undefined;assert.equal(removed(),false)
})
