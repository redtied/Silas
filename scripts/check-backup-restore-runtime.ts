// Real Electron restore into an entirely synthetic userData folder; no external
// network, current browser profile or user's actual backups are used.
import { app, session } from 'electron'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Backups, applyDeferredRestore, applySecretsAndCookies } from '../src/main/backup'
import { write, type BackupFile } from '../src/main/backup-core'
import { openVault, encrypt, decrypt } from '../src/main/vault'
import { Profiles } from '../src/main/profiles'
import { Secrets } from '../src/main/secrets'
import { Library } from '../src/main/proxies'

const dir = mkdtempSync(join(tmpdir(),'silas-backup-runtime-'))
app.setPath('userData',dir)
const put = (file:string,value:unknown) => writeFileSync(join(dir,file),JSON.stringify(value))
const data = (name:string,value:unknown): BackupFile => {
  const b=Buffer.from(JSON.stringify(value)); return {pathName:name,data:b,size:b.length}
}
async function run() {
  await app.whenReady()
  assert.equal(await openVault(),true)
  put('profiles.json',[{id:1,name:'Existing',mode:'privacy',seed:123}])
  mkdirSync(join(dir,'Partitions','profile-1'),{recursive:true}); writeFileSync(join(dir,'Partitions','profile-1','old.txt'),'old-profile')
  mkdirSync(join(dir,'profile-data','1'),{recursive:true}); writeFileSync(join(dir,'profile-data','1','old.txt'),'old-data')
  mkdirSync(join(dir,'history'),{recursive:true}); writeFileSync(join(dir,'history','1.bin'),'old-history')
  writeFileSync(join(dir,'secrets.bin'),await encrypt(JSON.stringify({'1':{password:'old-profile-secret'}})))
  writeFileSync(join(dir,'passwords.bin'),'old-password-vault')
  put('proxies.json',[{id:1,name:'Old',type:'http',host:'old.example.test',port:8080,login:'old'}])
  const file=join(dir,'synthetic.silasbackup')
  const files=[
    data('profiles.json',[{id:1,name:'Incoming',mode:'privacy',seed:456,proxy:{type:'http',host:'new.example.test',port:8080,login:'new',libraryId:1}}]),
    data('proxies.json',[{id:1,name:'New',type:'http',host:'new.example.test',port:8080,login:'new'}]),
    data('_secrets.json',{secrets:JSON.stringify({'1':{password:'incoming-profile-secret'},'77':{password:'orphan-secret'}}),proxyCfg:{'1':'incoming-proxy-secret'}}),
    data('_cookies/1.json',[{domain:'example.test',hostOnly:true,name:'incoming',value:'cookie-value',path:'/',secure:false,httpOnly:true,session:false,expirationDate:Date.now()/1000+3600,sameSite:'lax'}]),
  ]
  await write(file,{type:'full',created:Date.now(),profilesCount:1,withData:true,withSecrets:true},files,'synthetic-backup-password')
  const service = new Backups(new Profiles(),{} as never,new Secrets(),new Library())
  await service.prepareRestore(file,'synthetic-backup-password')
  const stage = join(dir,'restore-pending','files')
  assert.equal(existsSync(join(stage,'_secrets.json')),false)
  assert.equal(existsSync(join(stage,'_cookies')),false)
  assert.equal(existsSync(join(stage,'_cookie-encrypted','1.json.bin')),true)
  const stagedSecret=JSON.parse((await decrypt(readFileSync(join(stage,'secrets.bin')))).text)
  assert.deepEqual(stagedSecret,{'1':{password:'incoming-profile-secret'}})
  console.log('PASS preparation encrypts imported vault and cookies locally, drops orphan secrets')
  applyDeferredRestore()
  const restored = new Profiles(), secrets = new Secrets(), library = new Library()
  await Promise.all([secrets.load(), library.load()])
  await applySecretsAndCookies(secrets,library)
  assert.equal(restored.find(1)?.name,'Incoming')
  assert.equal(secrets.give(1,'password'),'incoming-profile-secret')
  assert.equal(library.password(1),'incoming-proxy-secret')
  assert.equal(secrets.give(77,'password'),null)
  assert.equal(existsSync(join(dir,'Partitions','profile-1','old.txt')),false)
  assert.equal(existsSync(join(dir,'profile-data','1','old.txt')),false)
  assert.equal(existsSync(join(dir,'history','1.bin')),false)
  assert.equal(existsSync(join(dir,'passwords.bin')),false)
  const cookie = (await session.fromPartition('persist:profile-1').cookies.get({name:'incoming'}))[0]
  assert.equal(cookie.value,'cookie-value')
  assert.equal(cookie.httpOnly,true)
  const rollback=readdirSync(dir).find(n=>n.startsWith('before-restore-'))
  assert.ok(rollback)
  assert.equal(readFileSync(join(dir,rollback,'Partitions','profile-1','old.txt'),'utf8'),'old-profile')
  assert.equal(readFileSync(join(dir,rollback,'profile-data','1','old.txt'),'utf8'),'old-data')
  assert.equal(readFileSync(join(dir,rollback,'history','1.bin'),'utf8'),'old-history')
  assert.equal(readFileSync(join(dir,rollback,'passwords.bin'),'utf8'),'old-password-vault')
  assert.equal(JSON.parse((await decrypt(readFileSync(join(dir,rollback,'secrets.bin')))).text)['1'].password,'old-profile-secret')
  assert.equal(existsSync(join(dir,'restore-pending')),false)
  console.log('PASS full replacement: real safeStorage and Chromium cookie restored, unrelated old stores held intact in rollback')
}
const timeout=setTimeout(()=>{console.error('TIMEOUT');app.exit(1)},90_000)
run().then(()=>{clearTimeout(timeout);app.exit(0)},e=>{clearTimeout(timeout);console.error(e);app.exit(1)})
