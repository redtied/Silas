import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Backups } from '../src/main/backup'
import { write, extractWithMetadata, type BackupFile } from '../src/main/backup-core'
import { localKey, proof, PROOF, pending } from '../src/main/restore-core'
const data=(pathName:string,value:unknown):BackupFile=>{const b=Buffer.from(JSON.stringify(value));return {pathName,data:b,size:b.length}}
async function fixture(){
 const ud=fs.mkdtempSync(join(tmpdir(),'silas-restore-commit-qa-')); process.env.SILAS_TEST_DIR=ud
 fs.writeFileSync(join(ud,'profiles.json'),JSON.stringify([{id:1,name:'Current',mode:'privacy',seed:123}]))
 const files=[data('profiles.json',[{id:1,name:'Incoming',mode:'privacy',seed:123}])];files.push(data(PROOF,proof(localKey(ud),files)))
 const archive=join(ud,'synthetic.silasbackup');await write(archive,{type:'settings',created:1,profilesCount:1,withData:false,withSecrets:false},files)
 return {ud,archive,bytes:fs.statSync(archive).size,service:new Backups({} as never,{} as never,{} as never,{} as never)}
}
for(const action of ['removed','replaced'] as const) test(`restore result remains successful with verified size when archive is ${action} at pending publication`, async t=>{
 const {ud,archive,bytes,service}=await fixture()
 try {
  const rename=fs.renameSync;let committed=false
  t.mock.method(fs,'renameSync',(from:fs.PathLike,to:fs.PathLike)=>{
   rename(from,to)
   if(to===pending(ud)){committed=true;fs.unlinkSync(archive);if(action==='replaced')fs.writeFileSync(archive,'unrelated local fixture')}
  })
  const result=await service.prepareRestore(archive)
  assert.equal(committed,true);assert.equal(result.byte,bytes);assert.equal(result.type,'settings');assert.equal(service.busy,false)
  assert.ok(fs.existsSync(join(pending(ud),'ready.json')));assert.equal(JSON.parse(fs.readFileSync(join(pending(ud),'files','profiles.json'),'utf8'))[0].name,'Incoming')
  assert.equal(JSON.parse(fs.readFileSync(join(ud,'profiles.json'),'utf8'))[0].name,'Current');assert.equal(fs.readdirSync(ud).some(n=>n.startsWith('restore-staging-')),false)
  await assert.rejects(()=>service.prepareRestore(archive),/pending/)
 } finally {t.mock.restoreAll();fs.rmSync(ud,{recursive:true,force:true})}
})
test('failed pending publication leaves old live data and no prepared restore',async t=>{
 const {ud,archive,service}=await fixture();try{
  const rename=fs.renameSync;t.mock.method(fs,'renameSync',(from:fs.PathLike,to:fs.PathLike)=>{if(to===pending(ud))throw Error('synthetic publication failure');rename(from,to)})
  await assert.rejects(()=>service.prepareRestore(archive),/synthetic publication failure/)
  assert.equal(fs.existsSync(pending(ud)),false);assert.equal(service.busy,false);assert.equal(fs.readdirSync(ud).some(n=>n.startsWith('restore-staging-')),false);assert.equal(JSON.parse(fs.readFileSync(join(ud,'profiles.json'),'utf8'))[0].name,'Current');assert.ok(fs.existsSync(archive))
 }finally{t.mock.restoreAll();fs.rmSync(ud,{recursive:true,force:true})}
})
// POSIX permits renaming an open regular file. Windows may deny such a rename
// based on sharing mode; the post-publication tests above run on both.
test('header and extraction stay bound to the same opened archive after pathname replacement',{skip:process.platform==='win32'},async()=>{
 const {ud,archive,bytes}=await fixture();try{
  const out=join(ud,'out');const result=await extractWithMetadata(archive,out,undefined,undefined,()=>{fs.renameSync(archive,join(ud,'old.silasbackup'));fs.writeFileSync(archive,'unrelated local fixture')})
  assert.equal(result.fileSize,bytes);assert.equal(result.manifest.type,'settings');assert.equal(JSON.parse(fs.readFileSync(join(out,'profiles.json'),'utf8'))[0].name,'Incoming');assert.equal(fs.readFileSync(archive,'utf8'),'unrelated local fixture')
 }finally{fs.rmSync(ud,{recursive:true,force:true})}
})
