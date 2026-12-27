import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, renameSync, readdirSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { MAGIC, extract, validateManifest, type Manifest } from '../src/main/backup-core'
import { localKey, proof, PROOF, validateRestoreManifest, validateRestoreFiles, startRestore, recoverRestore, finishRestore, pending, markStage, discardStaleStages, settingsForArchive, localizeRestoredSettings, profileForArchive, localizeRestoredProfiles, sessionForArchive } from '../src/main/restore-core'

const folder = () => mkdtempSync(join(tmpdir(),'silas-restore-test-'))
const put = (root: string, file: string, value: unknown) => writeFileSync(join(root,file),JSON.stringify(value))
const meta = (type: 'settings'|'full', files: string[]): Manifest => ({
  format:'silas-backup',version:1,type,created:1,profilesCount:1,
  withData:type === 'full',withSecrets:type === 'full',
  ...(type==='full' ? {cipher:{salt:Buffer.alloc(16).toString('base64'),N:32768,r:8,p:1,aad:1}} : {}),
  files:files.map(pathName => ({pathName,size:1})),
})
const profile = (name:string,host='proxy-a.test') => [{id:1,name,mode:'privacy',seed:123,proxy:{type:'http',host,port:8080,login:'name',libraryId:1}}]
const proxy = (host='proxy-a.test', passwordEnc?:string) => [{id:1,name:'proxy',type:'http',host,port:8080,login:'name',...(passwordEnc ? {passwordEnc}: {})}]
function setup() {
  const ud=folder(), stage=join(pending(ud),'files'); mkdirSync(stage,{recursive:true})
  put(ud,'profiles.json',profile('Current')); put(ud,'proxies.json',proxy('proxy-a.test','synthetic-encrypted'))
  mkdirSync(join(ud,'Partitions','profile-1'),{recursive:true})
  writeFileSync(join(ud,'Partitions','profile-1','old.txt'),'old-profile')
  mkdirSync(join(ud,'profile-data','1'),{recursive:true})
  writeFileSync(join(ud,'profile-data','1','private.txt'),'old-data')
  mkdirSync(join(ud,'history'),{recursive:true}); writeFileSync(join(ud,'history','1.bin'),'old-history')
  for(const name of ['secrets.bin','passwords.bin','site-rules.json','vpn.bin','walletconnect.json']) writeFileSync(join(ud,name),'old-'+name)
  put(stage,'profiles.json',profile('Backup')); put(stage,'proxies.json',proxy())
  return {ud,stage}
}
const sign = (ud:string,stage:string,m:Manifest) => {
  for (const f of m.files.filter(f=>f.pathName!==PROOF)) f.size=statSync(join(stage,f.pathName)).size
  put(stage,PROOF,proof(localKey(ud),m.files.map(f=>({...f,abs:join(stage,f.pathName)}))))
  const f=m.files.find(f=>f.pathName===PROOF)
  if (f) f.size=statSync(join(stage,PROOF)).size
}

test('settings-only restore: same local proof and bindings preserve matching proxy ciphertext and profile storage', () => {
  const {ud,stage}=setup(), m=meta('settings',['profiles.json','proxies.json',PROOF])
  sign(ud,stage,m); validateRestoreManifest(m)
  const merged=validateRestoreFiles(ud,stage,m)
  assert.equal(merged[0].passwordEnc,'synthetic-encrypted')
  put(stage,'proxies.json',merged)
  const rollback=startRestore(ud,'settings')
  assert.equal(JSON.parse(readFileSync(join(ud,'profiles.json'),'utf8'))[0].name,'Backup')
  assert.equal(readFileSync(join(ud,'Partitions','profile-1','old.txt'),'utf8'),'old-profile')
  assert.equal(readFileSync(join(ud,'passwords.bin'),'utf8'),'old-passwords.bin')
  assert.equal(JSON.parse(readFileSync(join(ud,rollback,'profiles.json'),'utf8'))[0].name,'Current')
  assert.equal(finishRestore(ud),rollback); assert.equal(recoverRestore(ud),'committed')
})

test('legacy, foreign and changed-proxy settings restores fail closed before active files move', () => {
  const {ud,stage}=setup(), m=meta('settings',['profiles.json','proxies.json',PROOF])
  assert.throws(()=>validateRestoreFiles(ud,stage,m),/Settings restore refused/)
  sign(folder(),stage,m)
  assert.throws(()=>validateRestoreFiles(ud,stage,m),/Settings restore refused/)
  put(stage,'profiles.json',profile('Backup','different-proxy.test')); sign(ud,stage,m)
  assert.throws(()=>validateRestoreFiles(ud,stage,m),/Settings restore refused/)
  assert.equal(readFileSync(join(ud,'Partitions','profile-1','old.txt'),'utf8'),'old-profile')
  assert.equal(JSON.parse(readFileSync(join(ud,'profiles.json'),'utf8'))[0].name,'Current')
})

test('full replacement: overlapping ID and archive with no partition files cannot attach local partition, history, credentials or profile data', () => {
  const {ud,stage}=setup(), m=meta('full',['profiles.json','proxies.json','_secrets.json'])
  validateRestoreManifest(m)
  validateRestoreFiles(ud,stage,m)
  // After preparation, all restored secrets are encrypted and the partition root is fresh.
  writeFileSync(join(stage,'secrets.bin'),'incoming-encrypted-secret')
  mkdirSync(join(stage,'Partitions'))
  localKey(ud); const oldKey=localKey(ud); localKey(stage)
  writeFileSync(join(ud,'profile-id-high-water.json'),'7')
  const rollback=startRestore(ud,'full')
  assert.equal(existsSync(join(ud,'Partitions','profile-1','old.txt')),false)
  for(const name of ['profile-data','passwords.bin','history','site-rules.json','vpn.bin','walletconnect.json']) assert.equal(existsSync(join(ud,name)),false,name)
  assert.equal(readFileSync(join(ud,'secrets.bin'),'utf8'),'incoming-encrypted-secret')
  assert.equal(readFileSync(join(ud,'profile-id-high-water.json'),'utf8'),'7')
  assert.notDeepEqual(localKey(ud),oldKey)
  assert.deepEqual(readFileSync(join(ud,rollback,'backup-origin.key')),oldKey)
  assert.equal(readFileSync(join(ud,rollback,'Partitions','profile-1','old.txt'),'utf8'),'old-profile')
  assert.equal(readFileSync(join(ud,rollback,'profile-data','1','private.txt'),'utf8'),'old-data')
  assert.equal(readFileSync(join(ud,rollback,'history','1.bin'),'utf8'),'old-history')
  assert.equal(readFileSync(join(ud,rollback,'passwords.bin'),'utf8'),'old-passwords.bin')
})

test('failed move and interrupted full restore roll back the old profile/vault/partition intact', () => {
  for(const failure of ['move','crash']) {
    const {ud,stage}=setup(); mkdirSync(join(stage,'Partitions')); writeFileSync(join(stage,'secrets.bin'),'incoming')
    if(failure==='move') {
      let count=0
      assert.throws(()=>startRestore(ud,'full',(from,to)=>{if(++count===3)throw new Error('test move failure');renameSync(from,to)}),/test move failure/)
    } else {
      startRestore(ud,'full')
      mkdirSync(join(ud,'history'),{recursive:true}); writeFileSync(join(ud,'history','new.bin'),'generated after switch')
      assert.equal(recoverRestore(ud),'rolled-back')
    }
    assert.equal(JSON.parse(readFileSync(join(ud,'profiles.json'),'utf8'))[0].name,'Current')
    assert.equal(readFileSync(join(ud,'Partitions','profile-1','old.txt'),'utf8'),'old-profile')
    assert.equal(readFileSync(join(ud,'history','1.bin'),'utf8'),'old-history')
    assert.equal(readFileSync(join(ud,'secrets.bin'),'utf8'),'old-secrets.bin')
    assert.equal(existsSync(pending(ud)),false)
    assert.ok(readdirSync(ud).some(n=>n.startsWith('before-restore-') && existsSync(join(ud,n,'rollback-complete.json'))))
  }
})

test('temporary marker, unknown ID, duplicate ID and unsupported restore roots are rejected', () => {
  const {ud,stage}=setup(), m=meta('full',['profiles.json','proxies.json','_secrets.json'])
  assert.throws(()=>validateRestoreManifest(meta('full',['profiles.json'])),/Incomplete/)
  assert.throws(()=>validateRestoreManifest(meta('settings',['profiles.json','_cookies/1.json'])),/unsupported/)
  assert.throws(()=>validateRestoreManifest(meta('settings',['profiles.json','session.json'])),/unsupported/)
  assert.throws(()=>validateRestoreManifest(meta('full',['profiles.json','_secrets.json','plugins/a.js'])),/unsupported/)
  assert.throws(()=>validateRestoreFiles(ud,stage,meta('full',['profiles.json','_secrets.json','Partitions/profile-2/a'])),/unknown profile/)
  put(ud,'one-time-deletions.json',[3])
  assert.throws(()=>validateRestoreFiles(ud,stage,m),/finish cleanup/)
  put(ud,'one-time-deletions.json',[])
  put(ud,'profile-deletions.json',[{id:3,seed:123}])
  assert.throws(()=>validateRestoreFiles(ud,stage,m),/finish cleanup/)
  put(ud,'profile-deletions.json',[])
  put(stage,'profiles.json',[...profile('A'),...profile('B')])
  assert.throws(()=>validateRestoreFiles(ud,stage,m),/duplicate/)
  assert.equal(readFileSync(join(ud,'secrets.bin'),'utf8'),'old-secrets.bin')
})

test('malformed paths and archive size inconsistencies cannot be extracted', async () => {
  for(const files of [['a','A'],['folder/a','Folder/b'],['folder','folder/a'],['foo:bar'],['CON.txt'],['..'],['a.'],['a\\\\b']]) {
    assert.throws(()=>validateManifest(meta('settings',files)))
  }
  const ud=folder(), m=meta('settings',['profiles.json'])
  const header=Buffer.from(JSON.stringify(m)), length=Buffer.alloc(4); length.writeUInt32LE(header.length)
  const archive=join(ud,'bad.silasbackup')
  for(const bytes of [Buffer.alloc(0),Buffer.from('12')]) {
    const body=Buffer.concat([MAGIC,length,header,bytes])
    writeFileSync(archive,Buffer.concat([body,createHash('sha256').update(body).digest()]))
    await assert.rejects(()=>extract(archive,join(ud,'extract')))
  }
})


test('startup removes only owned orphan extraction stages; backup source and unrelated directory stay intact', () => {
  const ud=folder()
  const owned=join(ud,'restore-staging-AbCd12'), other=join(ud,'restore-staging-XyZa98')
  mkdirSync(owned); mkdirSync(other)
  markStage(owned)
  writeFileSync(join(owned,'_secrets.json'),'temporary plaintext')
  writeFileSync(join(other,'user-file'),'not generated by restore')
  writeFileSync(join(ud,'source.silasbackup'),'original encrypted backup')
  discardStaleStages(ud)
  assert.equal(existsSync(owned),false)
  assert.equal(readFileSync(join(other,'user-file'),'utf8'),'not generated by restore')
  assert.equal(readFileSync(join(ud,'source.silasbackup'),'utf8'),'original encrypted backup')
})


test('settings proof authenticates settings content, assets and paths; security credentials are omitted',()=>{
  const {ud,stage}=setup()
  const current={translation:{server:'https://translate.example.test/translate',language:'en',key:'test-service-secret'},api:{turnOn:true,port:3456,token:'test-token'},pin:{salt:'test-salt',hash2:'test-verifier'},extensions:['C:/local/test-extension'],backups:{auto:true,folder:'C:/local/backup',keep:3},language:'en'}
  put(ud,'settings.json',current)
  const sanitized=settingsForArchive(current)
  assert.equal(sanitized.api,undefined)
  assert.equal(sanitized.pin,undefined)
  assert.equal(sanitized.extensions,undefined)
  assert.equal(sanitized.backups,undefined)
  assert.equal((sanitized.translation as Record<string,unknown>).key,undefined)
  put(stage,'settings.json',sanitized)
  mkdirSync(join(stage,'themes'),{recursive:true}); writeFileSync(join(stage,'themes','example.json'),'authentic')
  const m=meta('settings',['profiles.json','proxies.json','settings.json','themes/example.json',PROOF])
  sign(ud,stage,m)
  assert.ok(validateRestoreFiles(ud,stage,m))
  writeFileSync(join(stage,'themes','example.json'),'tampered!')
  assert.throws(()=>validateRestoreFiles(ud,stage,m),/Settings restore refused/)
  writeFileSync(join(stage,'themes','example.json'),'authentic')
  put(stage,'settings.json',{...sanitized,language:'ru'})
  assert.throws(()=>validateRestoreFiles(ud,stage,m),/Settings restore refused/)
  put(stage,'settings.json',sanitized)
  localizeRestoredSettings(ud,stage,'settings')
  const local=JSON.parse(readFileSync(join(stage,'settings.json'),'utf8'))
  assert.deepEqual(local.pin,current.pin)
  assert.deepEqual(local.api,current.api)
  assert.deepEqual(local.extensions,current.extensions)
  assert.deepEqual(local.backups,current.backups)
  assert.equal(local.translation.key,current.translation.key)
  put(stage,'settings.json',{...sanitized,translation:{server:'https://different.example.test',language:'en'}})
  localizeRestoredSettings(ud,stage,'settings')
  assert.equal(JSON.parse(readFileSync(join(stage,'settings.json'),'utf8')).translation.key,undefined)
  localizeRestoredSettings(ud,stage,'full')
  const full=JSON.parse(readFileSync(join(stage,'settings.json'),'utf8'))
  assert.deepEqual(full.pin,current.pin)
  assert.equal(full.api,undefined); assert.equal(full.extensions,undefined); assert.equal(full.backups.auto,false)
})
test('legacy full manifests with unauthenticated metadata are refused by restore policy',()=>{
  const m=meta('full',['profiles.json','_secrets.json'])
  delete m.cipher!.aad
  assert.throws(()=>validateRestoreManifest(m),/Legacy full archive/)
})


test('light archive omits notes, browsing metadata, old credentials and local paths; same-install retains them',()=>{
  const {ud,stage}=setup()
  const p={...profile('Current')[0],notes:'test secret note',zoom:{'private.example.test':125},lastSignIn:123,proxyGeo:{ip:'192.0.2.1'},downloadFolder:'C:/private',extOff:['C:/local/test'],account:{password:'old plaintext'}}
  put(ud,'profiles.json',[p])
  const light=profileForArchive(p,false)
  for(const name of ['notes','zoom','lastSignIn','proxyGeo','downloadFolder','extOff','account']) assert.equal(light[name],undefined,name)
  put(stage,'profiles.json',[light])
  localizeRestoredProfiles(ud,stage,'settings')
  const restored=JSON.parse(readFileSync(join(stage,'profiles.json'),'utf8'))[0]
  assert.equal(restored.notes,p.notes); assert.deepEqual(restored.zoom,p.zoom); assert.deepEqual(restored.proxyGeo,p.proxyGeo)
  assert.equal(restored.downloadFolder,p.downloadFolder)
  const full=profileForArchive(p,true)
  assert.equal(full.notes,p.notes); assert.deepEqual(full.zoom,p.zoom); assert.equal(full.account,undefined); assert.equal(full.downloadFolder,undefined)
  const session=sessionForArchive({profiles:{'1':{urls:['file:///C:/test/private.txt','https://example.test/?token=synthetic'],active:1},'2':{urls:['https://other.example.test'],active:0}}},new Set([1]))
  assert.deepEqual(JSON.parse(JSON.stringify(session)),{profiles:{'1':{urls:['start','https://example.test/?token=synthetic'],active:1}}})
})


test('local backup identity is exclusive, stable, and rejects oversized or invalid keys',()=>{
  const ud=folder()
  try {
    const first=localKey(ud)
    assert.equal(first.length,32)
    assert.deepEqual(localKey(ud),first)
    writeFileSync(join(ud,'backup-origin.key'),Buffer.alloc(33))
    assert.throws(()=>localKey(ud))
    writeFileSync(join(ud,'backup-origin.key'),Buffer.alloc(31))
    assert.throws(()=>localKey(ud))
  } finally { rmSync(ud,{recursive:true,force:true}) }
})
