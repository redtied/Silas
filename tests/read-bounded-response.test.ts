import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readBoundedResponse, readBoundedText } from '../src/main/read-bounded-response'
import { requestTips } from '../src/main/search-suggestions'
import { Update } from '../src/main/updater'
import { app, net, type Session } from 'electron'
import type { Settings } from '../src/main/settings'

test('bounded response reads exact limit and cancels oversized advertised bodies',async()=>{
 assert.deepEqual(await readBoundedResponse(new Response(Uint8Array.from([1,2,3])),3),Buffer.from([1,2,3]))
 let cancelled=false
 const body=new ReadableStream<Uint8Array>({cancel(){cancelled=true}})
 assert.equal(await readBoundedResponse(new Response(body,{headers:{'content-length':'999'}}),16),null)
 assert(cancelled)
})
test('streamed response with missing or false Content-Length is stopped at the bound',async()=>{
 let cancelled=false,pulls=0
 const body=new ReadableStream<Uint8Array>({pull(c){pulls++;c.enqueue(new Uint8Array(8))},cancel(){cancelled=true}})
 assert.equal(await readBoundedResponse(new Response(body,{headers:{'content-length':'1'}}),12),null)
 assert(cancelled);assert(pulls<=3)
})

test('service text limit measures decoded bytes, handles UTF-8 and cancels overflow',async()=>{
 const raw='\u65e5\u672c\u8a9e'; const bytes=Buffer.byteLength(raw,'utf8')
 assert.equal(await readBoundedText(new Response(raw),bytes),raw)
 assert.equal(await readBoundedText(new Response(raw),bytes-1),null)
 let cancelled=false,pulls=0
 const stream=new ReadableStream<Uint8Array>({pull(c){pulls++;c.enqueue(new Uint8Array(1024))},cancel(){cancelled=true}})
 assert.equal(await readBoundedText(new Response(stream,{headers:{'content-length':'1'}}),1024),null)
 assert.equal(cancelled,true);assert(pulls<=3)
 assert.equal(await readBoundedText(new Response(null),1024),null)
})


test('search suggestion service enforces stream bound and omits credentials/referrer',async()=>{
 let cancelled=false,calls=0
 const stream=new ReadableStream<Uint8Array>({pull(c){c.enqueue(new Uint8Array(32768))},cancel(){cancelled=true}})
 const fake={fetch:async (_url:string,options:RequestInit)=>{calls++;assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');assert.equal(options.redirect,'error');return calls===1?new Response(stream,{headers:{'content-length':'1'}}):new Response(JSON.stringify(['test',['one','two']]))}} as unknown as Session
 assert.deepEqual(await requestTips(fake,'google','test'),[]);assert(cancelled)
 assert.deepEqual(await requestTips(fake,'google','test'),['one','two'])
})

test('update check rejects oversized bodies and does not send cookies or follow redirects',async()=>{
 const network=net as unknown as {fetch?: (url:string,opts:RequestInit)=>Promise<Response>}
 const application=app as unknown as {getVersion?:()=>string}
 const priorFetch=network.fetch, priorVersion=application.getVersion
 let calls=0,cancelled=false
 try {
  application.getVersion=()=> '1.0.2'
  network.fetch=async (_url,opts)=>{calls++;assert.equal(opts.credentials,'omit');assert.equal(opts.referrerPolicy,'no-referrer');assert.equal(opts.redirect,'error');assert(opts.signal instanceof AbortSignal)
   if(calls===1)return new Response(new ReadableStream<Uint8Array>({pull(c){c.enqueue(new Uint8Array(65536))},cancel(){cancelled=true}}),{headers:{'content-length':'1'}})
   return new Response(JSON.stringify({tag_name:'v1.0.3',html_url:'https://example.test/release',body:'Test notes'}))
  }
  const updater=new Update({get:()=>({updates:true})} as unknown as Settings)
  assert.equal(await updater.check(true),null);assert(cancelled)
  assert.deepEqual(await updater.check(true),{version:'1.0.3',address:'https://example.test/release',notes:'Test notes'})
 } finally { if(priorFetch)network.fetch=priorFetch;else delete network.fetch;if(priorVersion)application.getVersion=priorVersion;else delete application.getVersion }
})
