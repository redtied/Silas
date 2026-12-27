import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cookieFuseEnabled, cookieProtectionMarker, reserveCookieProtection, cookieStartupDecision } from '../src/main/cookie-protection'

const marker=Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX')
const wire=(state:number)=>Buffer.concat([Buffer.alloc(19),marker,Buffer.from([1,2,49,state]),Buffer.alloc(17)])
async function* chunks(data:Buffer){for(let i=0;i<data.length;i+=7)yield data.subarray(i,i+7)}
test('native cookie encryption flag must be present and enabled in every detected slice',async()=>{
  assert.equal(await cookieFuseEnabled(chunks(wire(49))),true)
  assert.equal(await cookieFuseEnabled(chunks(wire(48))),false)
  assert.equal(await cookieFuseEnabled(chunks(Buffer.concat([wire(49),wire(48)]))),false)
  assert.equal(await cookieFuseEnabled(chunks(Buffer.alloc(12))),false)
})
test('unprotected runtime cannot reopen a protected store; migration needs explicit choice',()=>{
  assert.equal(cookieStartupDecision(true,true,true,'none',true),'confirm')
  assert.equal(cookieStartupDecision(true,true,true,'none',false),'mark')
  assert.equal(cookieStartupDecision(false,false,true,'none',true),'allow')
  assert.equal(cookieStartupDecision(false,false,true,'protected',true),'block')
  assert.equal(cookieStartupDecision(true,false,true,'none',false),'block')
  assert.equal(cookieStartupDecision(true,true,false,'none',false),'block')
  assert.equal(cookieStartupDecision(true,true,true,'invalid',false),'block')
  assert.equal(cookieStartupDecision(true,true,true,'protected',true),'allow')
})
test('marker is durable and never silently overwritten',()=>{
  const dir=mkdtempSync(join(tmpdir(),'silas-cookie-marker-test-'))
  try{
    assert.equal(cookieProtectionMarker(dir),'none');reserveCookieProtection(dir)
    assert.equal(cookieProtectionMarker(dir),'protected');assert.throws(()=>reserveCookieProtection(dir))
    writeFileSync(join(dir,'.silas-cookie-encryption-v1'),'bad')
    assert.equal(cookieProtectionMarker(dir),'invalid')
  }finally{rmSync(dir,{recursive:true,force:true})}
})
