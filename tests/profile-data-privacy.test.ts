import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Profiles } from '../src/main/profiles'
import { Secrets, proxySecretBinding } from '../src/main/secrets'
import { openVault, decrypt } from '../src/main/vault'
import { readDownloadStore, writeDownloadStore, retryUrl } from '../src/main/downloads-store'
import { checkedProfileDataFolder, checkedQuarantineFolder, removeQuarantineFolder, removeProfileDataFolder } from '../src/main/profile-data'
import { downloadsConflict, defaultDownloadFolder, usesAnotherDefaultFolder } from '../src/main/download-paths'
import { pendingExplicitDeletions, markExplicitDeletion, completeExplicitDeletions, eraseOneTime } from '../src/main/one-time'
import { ProfileViewEpochs, reloadAddress } from '../src/main/profile-view-boundary'

const temp=()=>{const p=mkdtempSync(join(tmpdir(),'silas-data-privacy-'));process.env.SILAS_TEST_DIR=p;return p}
const defaults={mode:'privacy' as const,syncZone:true,syncLanguage:true,hideWebrtc:true,geoByCountry:true,clientHints:true}
const proxy={type:'http' as const,host:'old.example.test',port:8080,login:'name'}

test('legacy download file is not removed before protected replacement; stored query and local path round trip only via vault',async()=>{
  const ud=temp();await openVault()
  const folder=checkedProfileDataFolder(1,true)!,legacy=join(folder,'downloads.json')
  const pathname=join(ud,'private.pdf'),url='https://example.test/download?token=synthetic'
  const value={cleanup:false,spisok:[{id:12,profileId:99,nameText:'private.pdf',url,pathName:pathname,size:7,received:7,speed:0,state:'done' as const,finished:true,program:false}]}
  writeFileSync(legacy,JSON.stringify(value))
  const loaded=await readDownloadStore(1)
  assert.equal(loaded.valid,true);assert.equal(loaded.migrate,true);assert.equal(loaded.value.spisok[0].profileId,1)
  assert.equal(await writeDownloadStore(1,loaded.value,()=>false),false)
  assert.equal(existsSync(legacy),true)
  assert.equal(await writeDownloadStore(1,loaded.value),true)
  assert.equal(existsSync(legacy),false)
  assert.deepEqual(JSON.parse((await decrypt(readFileSync(join(folder,'downloads.bin')))).text),loaded.value)
  assert.equal((await readDownloadStore(1)).value.spisok[0].url,url)
  assert.equal(retryUrl('https://name:password@example.test/file'),'')
  assert.equal(retryUrl('file:///C:/test/private.txt'),'')
})
test('profile folders are stable and cannot overlap by spelling, ancestry or a reserved future profile',()=>{
  const ud=temp(),d1=defaultDownloadFolder(ud,1),d2=defaultDownloadFolder(ud,2)
  assert.notEqual(d1,d2);assert.equal(downloadsConflict(d1,d2),false)
  assert.equal(downloadsConflict(d1,join(d1,'child')),true)
  assert.equal(downloadsConflict(d1,join(d1,'..','Profile-1')),true)
  assert.equal(usesAnotherDefaultFolder(defaultDownloadFolder(ud,500),ud,1),true)
  assert.equal(usesAnotherDefaultFolder(defaultDownloadFolder(ud,1),ud,1),false)
})
test('quarantine cleanup accepts only the owned numeric subtree and does not remove another profile',()=>{
  const ud=temp(),q1=checkedQuarantineFolder(1,5,true)!,q2=checkedQuarantineFolder(2,5,true)!
  writeFileSync(join(q1,'synthetic.exe'),'not an executable')
  writeFileSync(join(q2,'keep.txt'),'keep')
  assert.equal(removeQuarantineFolder(1,5),true);assert.equal(existsSync(q1),false)
  assert.equal(readFileSync(join(q2,'keep.txt'),'utf8'),'keep')
})
test('quarantine and profile cleanup refuse a junction',t=>{
  const ud=temp(),folder=checkedProfileDataFolder(1,true)!,outside=join(ud,'unrelated');mkdirSync(outside);writeFileSync(join(outside,'keep'),'safe')
  try{symlinkSync(outside,join(folder,'quarantine'),'junction')}catch{t.skip('Junction creation unavailable');return}
  assert.equal(removeQuarantineFolder(1),false)
  assert.equal(removeProfileDataFolder(1),false)
  assert.equal(readFileSync(join(outside,'keep'),'utf8'),'safe')
})
test('ordinary deletion ticket reserved before metadata removal; conflicting identity not overwritten; verified cleanup retires ticket',()=>{
  const ud=temp();const profiles=new Profiles();const p=profiles.create('Delete me',defaults),other=profiles.all()[0]
  mkdirSync(join(ud,'Partitions','profile-'+p.id),{recursive:true})
  mkdirSync(join(ud,'Partitions','profile-'+other.id),{recursive:true})
  writeFileSync(join(ud,'Partitions','profile-'+other.id,'keep'),'other')
  assert.equal(profiles.deleteIt(p.id),true);assert.equal(profiles.find(p.id),undefined)
  assert.deepEqual(pendingExplicitDeletions(),[{id:p.id,seed:p.seed}])
  assert.equal(markExplicitDeletion(p.id,p.seed+1),false)
  assert.deepEqual(eraseOneTime([p.id]),[p.id]);assert.equal(completeExplicitDeletions([p.id]),true)
  assert.equal(pendingExplicitDeletions().length,0)
  assert.equal(readFileSync(join(ud,'Partitions','profile-'+other.id,'keep'),'utf8'),'other')
})
test('profile draft does not publish changed metadata and exact protected credential rollback keeps original binding',async()=>{
  temp();await openVault();const profiles=new Profiles();const secrets=new Secrets();await secrets.load()
  const p=profiles.create('Old',defaults,{proxy})
  await secrets.commitChanges(p.id,{proxyPassword:'old-synthetic'},proxy)
  const prior=secrets.captureProxyCredential(p.id)
  const prepared=profiles.prepareForm({...p,name:'New',proxy:{...proxy,host:'new.example.test'}})
  assert.ok(typeof prepared!=='string');assert.equal(profiles.find(p.id)?.proxy?.host,proxy.host)
  assert.equal(profiles.beginEdit(p.id),true)
  await secrets.commitChanges(p.id,{proxyPassword:'new-synthetic'},prepared.draft.proxy)
  assert.equal(secrets.giveProxy(p.id,proxy),null);assert.equal(secrets.giveProxy(p.id,prepared.draft.proxy),'new-synthetic')
  const expected=secrets.captureProxyCredential(p.id)
  profiles.setNotes(p.id,'concurrent change')
  assert.throws(()=>profiles.commitForm(prepared),/changed during edit/)
  await secrets.restoreProxyCredential(p.id,prior,expected)
  profiles.endEdit(p.id)
  assert.equal(profiles.find(p.id)?.proxy?.host,proxy.host);assert.equal(secrets.giveProxy(p.id,proxy),'old-synthetic')
  assert.equal(secrets.giveProxy(p.id,prepared.draft.proxy),null)
})
test('legacy plaintext source is untouched on failed migration, only stripped after endpoint-bound protected commit',async()=>{
  const ud=temp();await openVault()
  const original=JSON.stringify([{id:1,name:'Legacy',mode:'privacy',seed:123,proxy:{type:'http',host:proxy.host,port:proxy.port,user:proxy.login,pass:'legacy-synthetic'}}])
  const file=join(ud,'profiles.json');writeFileSync(file,original)
  const profiles=new Profiles()
  const failing={captureProxyCredential:()=>({password:null,binding:null}),commitChanges:async()=>{throw new Error('test failure')}} as unknown as Secrets
  await assert.rejects(()=>profiles.migratePasswords(failing),/test failure/)
  assert.equal(readFileSync(file,'utf8'),original)
  const secrets=new Secrets();await secrets.load();await profiles.migratePasswords(secrets)
  assert.equal(readFileSync(file,'utf8').includes('legacy-synthetic'),false)
  assert.equal(secrets.giveProxy(1,proxy),'legacy-synthetic')
  assert.equal(secrets.captureProxyCredential(1).binding,proxySecretBinding(proxy))
})
test('view epochs and address recovery reject old profile configurations including start pages',()=>{
  const epochs=new ProfileViewEpochs(),a=epochs.current(1),b=epochs.current(2)
  epochs.advance(1)
  assert.equal(epochs.matches(1,a),false);assert.equal(epochs.matches(2,b),true)
  const start='file:///silas/startpage/index.html',isStart=(u:string)=>u.split('#')[0]===start
  assert.equal(reloadAddress(start,undefined,undefined,undefined,isStart),'start')
  assert.equal(reloadAddress('about:blank','https://example.test/wanted',undefined,undefined,isStart),'https://example.test/wanted')
  assert.equal(reloadAddress('file:///private.txt',undefined,'https://example.test/last',undefined,isStart),'https://example.test/last')
})
