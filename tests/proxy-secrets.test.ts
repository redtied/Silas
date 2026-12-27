import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { Secrets, proxySecretBinding, isProxySecretBinding } from '../src/main/secrets'
import type { Proxy } from '../src/shared/ipc'
import { openVault, encrypt, decrypt } from '../src/main/vault'

const old: Proxy = {type:'http',host:'old.example.test',port:8080,login:'name'}
const next: Proxy = {type:'socks5',host:'new.example.test',port:1080,login:'name'}
const fixture=()=>{ const dir=mkdtempSync(join(tmpdir(),'silas-proxy-secrets-')); process.env.SILAS_TEST_DIR=dir; return {dir,file:join(dir,'secrets.bin')} }

test('encrypted proxy password is bound to the exact endpoint and login across crash/restart',async()=>{
 const x=fixture();try {
  await openVault(); const s=new Secrets(); await s.load()
  await s.commitChanges(1,{proxyPassword:'synthetic-old'},old)
  assert.equal(s.giveProxy(1,old),'synthetic-old')
  assert.equal(s.giveProxy(1,{...old,host:old.host.toUpperCase()}),'synthetic-old')
  for(const changed of [next,{...old,login:'different'},{...old,port:8081},{...old,type:'socks5' as const},{...old,libraryId:3}]) assert.equal(s.giveProxy(1,changed),null)
  const before=s.captureProxyCredential(1)
  await s.commitChanges(1,{proxyPassword:'synthetic-new'},next)
  const committed=s.captureProxyCredential(1)
  // Simulated crash after credential commit but before profile metadata commit.
  const reopened=new Secrets(); await reopened.load()
  assert.equal(reopened.giveProxy(1,old),null)
  assert.equal(reopened.giveProxy(1,next),'synthetic-new')
  await reopened.restoreProxyCredential(1,before,committed)
  assert.equal(reopened.giveProxy(1,old),'synthetic-old')
  assert.equal(reopened.giveProxy(1,next),null)
  const disk=JSON.parse((await decrypt(readFileSync(x.file))).text)
  assert.equal(disk['1'].proxyPasswordBinding,proxySecretBinding(old))
  assert.equal(isProxySecretBinding(disk['1'].proxyPasswordBinding),true)
  assert.equal(isProxySecretBinding(JSON.stringify(['http','old.example.test',0,''])),false)
 }finally{rmSync(x.dir,{recursive:true,force:true})}
})

test('legacy unbound proxy credential is retained but never sent without explicit re-entry',async()=>{
 const x=fixture();try {
  await openVault();writeFileSync(x.file,await encrypt(JSON.stringify({1:{proxyPassword:'synthetic-legacy',password:'synthetic-account'}})))
  const s=new Secrets();await s.load()
  const state=s.captureProxyCredential(1)
  assert.equal(state.binding,null);assert.equal(s.give(1,'proxyPassword'),'synthetic-legacy')
  assert.equal(s.giveProxy(1,old),null);assert.equal(s.giveProxy(1,next),null)
  await assert.rejects(()=>s.commitChanges(1,{proxyPassword:'synthetic-legacy'}),/Invalid secret update/)
  await s.commitChanges(1,{proxyPassword:'synthetic-reentered'},old)
  assert.equal(s.giveProxy(1,old),'synthetic-reentered')
  await s.restoreProxyCredential(1,state,s.captureProxyCredential(1))
  const reopened=new Secrets();await reopened.load()
  assert.equal(reopened.give(1,'proxyPassword'),'synthetic-legacy');assert.equal(reopened.giveProxy(1,old),null)
  assert.equal(reopened.give(1,'password'),'synthetic-account')
 }finally{rmSync(x.dir,{recursive:true,force:true})}
})

test('encryption and disk publication failure preserve prior memory and encrypted bytes',async()=>{
 const x=fixture();const original=safeStorage.encryptStringAsync
 try {
  await openVault();const s=new Secrets();await s.load()
  await s.commitChanges(1,{proxyPassword:'synthetic-old'},old)
  const before=readFileSync(x.file), state=s.captureProxyCredential(1)
  safeStorage.encryptStringAsync=async()=>{throw new Error('simulated encryption refusal')}
  await assert.rejects(()=>s.commitChanges(1,{proxyPassword:'not-published'},next))
  assert.deepEqual(s.captureProxyCredential(1),state);assert.deepEqual(readFileSync(x.file),before)
  safeStorage.encryptStringAsync=original
  // Simulate a rename refusal using an occupied destination directory in a separate synthetic store.
  const y=fixture();try {
   const blank=new Secrets();await blank.load();mkdirSync(y.file)
   await assert.rejects(()=>blank.commitChanges(1,{proxyPassword:'not-published'},next))
   assert.equal(blank.give(1,'proxyPassword'),null);assert.deepEqual(readdirSync(y.dir),['secrets.bin'])
  }finally{rmSync(y.dir,{recursive:true,force:true})}
 }finally{safeStorage.encryptStringAsync=original;rmSync(x.dir,{recursive:true,force:true})}
})

test('unavailable or unreadable vault refuses synchronous set before changing memory',async()=>{
 const x=fixture();const original=safeStorage.isAsyncEncryptionAvailable
 try {
  await openVault();const s=new Secrets();await s.load();await s.commitChanges(1,{proxyPassword:'synthetic-old'},old)
  const before=readFileSync(x.file)
  safeStorage.isAsyncEncryptionAvailable=async()=>false;await openVault()
  assert.throws(()=>s.set(1,'proxyPassword','not-published',next));assert.equal(s.giveProxy(1,old),'synthetic-old')
  assert.deepEqual(readFileSync(x.file),before)
  safeStorage.isAsyncEncryptionAvailable=original;await openVault()
  writeFileSync(x.file,'synthetic-corrupted-vault');const damaged=new Secrets();await damaged.load()
  assert.throws(()=>damaged.set(1,'proxyPassword','not-published',next));assert.equal(damaged.give(1,'proxyPassword'),null)
  assert.equal(readFileSync(x.file,'utf8'),'synthetic-corrupted-vault')
 }finally{safeStorage.isAsyncEncryptionAvailable=original;await openVault();rmSync(x.dir,{recursive:true,force:true})}
})
