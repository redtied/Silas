import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { net, session } from 'electron'
import { checkProxy } from '../src/main/proxycheck'

test('protected HTTPS IP check disallows redirects, bounds response bytes and decodes split response', async () => {
  const netStub = net as unknown as { request: (options: Record<string, unknown>) => unknown }
  const sessionStub = session as unknown as { fromPartition: (partition: string) => unknown }
  const beforeRequest = netStub.request, beforeSession = sessionStub.fromPartition
  let calls = 0, aborts = 0, cleaned = 0
  try {
    sessionStub.fromPartition = partition => {
      assert.match(partition, /^proxycheck-/)
      return {
        setProxy: async (route: { proxyRules: string }) => assert.equal(route.proxyRules, 'socks5://127.0.0.1:8080'),
        resolveProxy: async () => 'SOCKS5 127.0.0.1:8080',
        clearStorageData: async () => { cleaned++ },
        closeAllConnections: async () => {},
      }
    }
    netStub.request = (options) => {
      assert.equal(options.url, 'https://api64.ipify.org?format=json')
      assert.equal(options.useSessionCookies, false)
      assert.equal(options.redirect, 'error')
      assert.equal(typeof options.session, 'object')
      calls++
      const req = new EventEmitter() as EventEmitter & { abort():void; end():void }
      req.abort = () => { aborts++; req.emit('error', new Error('aborted')) }
      req.end = () => {
        const response = Object.assign(new EventEmitter(), { statusCode: calls===2 ? 200 : calls===3 ? 302 : 200 })
        req.emit('response', response)
        if (calls===1) {
          response.emit('data', Buffer.alloc(1024))
          response.emit('data', Buffer.alloc(1))
        } else if (calls===2) {
          const text = Buffer.from(JSON.stringify({ip:'203.0.113.8',ignored:'東京',timezone:'Asia/Tokyo'}))
          const split = text.indexOf(Buffer.from('東'))+1
          response.emit('data',text.subarray(0,split))
          response.emit('data',text.subarray(split))
        }
        response.emit('end')
      }
      return req
    }
    const route = 'socks5://127.0.0.1:8080'
    assert.equal((await checkProxy(undefined, null, route)).ok, false)
    const good = await checkProxy(undefined, null, route)
    assert.equal(good.ok, true)
    assert.equal(good.verified, false)
    assert.equal(good.diagnostic?.ip, '203.0.113.8')
    assert.equal(good.diagnostic?.location, undefined)
    assert.equal('geo' in good, false)
    assert.equal('timezone' in good.diagnostic!, false)
    assert.equal((await checkProxy(undefined, null, route)).ok, false)
    assert.equal(aborts, 2)
    assert.equal(cleaned, 3)
  } finally { netStub.request=beforeRequest; sessionStub.fromPartition=beforeSession }
})

test('DIRECT is not an implicit diagnostic; explicit IP-only and DNSBL modes are separate and stale route never requests', async () => {
  const { Resolver } = await import('node:dns/promises')
  const netStub = net as unknown as {request: (options:Record<string,unknown>)=>unknown}
  const sessionStub = session as unknown as {fromPartition: (partition:string)=>unknown}
  const resolveStub = Resolver.prototype as unknown as {resolve4:(name:string)=>Promise<string[]>}
  const oldNet=netStub.request,oldSession=sessionStub.fromPartition,oldResolve=resolveStub.resolve4
  let sessions=0,requests=0,dns=0,stale=false,markStale=false,unknown=false
  try {
    resolveStub.resolve4=async(name)=>{dns++;assert.match(name,/^8\.113\.0\.203\./);if(unknown)throw new Error('test resolver unavailable');return ['127.0.0.2']}
    sessionStub.fromPartition=()=>{
      sessions++
      return {
        setProxy:async(p:{mode:string})=>{assert.equal(p.mode,'direct');if(markStale)stale=true},
        resolveProxy:async()=> 'DIRECT',
        clearStorageData:async()=>{},
        closeAllConnections:async()=>{},
      }
    }
    netStub.request=(options)=>{
      requests++;assert.equal(options.useSessionCookies,false);assert.equal(options.redirect,'error')
      const req=new EventEmitter() as EventEmitter & {abort():void;end():void}
      req.abort=()=>{}
      req.end=()=>{
        const r=Object.assign(new EventEmitter(),{statusCode:200})
        req.emit('response',r)
        r.emit('data',Buffer.from(JSON.stringify({ip:'203.0.113.8'})))
        r.emit('end')
      }
      return req
    }
    assert.equal((await checkProxy(undefined,null)).ok,false)
    assert.equal(sessions,0);assert.equal(requests,0);assert.equal(dns,0)
    const only=await checkProxy(undefined,null,undefined,{direct:'ip-only'})
    assert.equal(only.ok,true);assert.equal(only.diagnostic?.ip,'203.0.113.8')
    assert.equal(only.diagnostic?.dnsbl,undefined,'must not claim a clean DNSBL result without doing it')
    assert.equal(requests,1);assert.equal(dns,0)
    const explicit=await checkProxy(undefined,null,undefined,{direct:'with-dnsbl'})
    assert.equal(explicit.ok,true);assert.equal(explicit.diagnostic?.dnsbl?.lists.length,5)
    assert.equal(requests,2);assert.equal(dns,5)
    unknown=true
    const failedDns=await checkProxy(undefined,null,undefined,{direct:'with-dnsbl'})
    assert.deepEqual(failedDns.diagnostic?.dnsbl,{lists:[],queried:5,answered:0})
    assert.equal('reputation' in failedDns,false)
    markStale=true
    const blocked=await checkProxy(undefined,null,undefined,{direct:'ip-only',current:()=>!stale})
    assert.equal(blocked.ok,false);assert.equal(requests,3);assert.equal(dns,10)
  } finally { netStub.request=oldNet;sessionStub.fromPartition=oldSession;resolveStub.resolve4=oldResolve }
})

