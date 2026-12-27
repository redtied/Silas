// Native OS cookie encryption migration: synthetic temporary datasets only.
import {mkdtempSync,cpSync,writeFileSync,readFileSync,realpathSync,rmSync,existsSync} from 'node:fs';
import {join,resolve,relative,isAbsolute,sep,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {flipFuses,getCurrentFuseWire,FuseVersion,FuseV1Options}=require('@electron/fuses');
const exe=require('electron');
const base=realpathSync(tmpdir()), scratch=mkdtempSync(join(base,'silas-cookie-encryption-qa-'));
const profile=join(scratch,'profile'), copy=join(scratch,'electron'), script=join(scratch,'fixture.cjs');
const results={};
writeFileSync(script,`const {app,session}=require('electron');const assert=require('node:assert/strict');const {mkdirSync}=require('node:fs');const path=require('node:path');
const dir=process.argv.find(x=>x.startsWith('--qa-profile=')).slice(13);const phase=process.argv.find(x=>x.startsWith('--qa-phase=')).slice(11);
mkdirSync(dir,{recursive:true});app.setPath('userData',dir);app.setPath('temp',dir);app.enableSandbox();app.commandLine.appendSwitch('disable-background-networking');
app.whenReady().then(async()=>{const ses=session.fromPartition('persist:profile-17');const url='https://synthetic-cookie.invalid/';const cookie=(name,value)=>({url,name,value,httpOnly:true,secure:true,sameSite:'no_restriction',expirationDate:Math.floor(Date.now()/1000)+3600});
if(phase==='old'){await ses.cookies.set(cookie('untouched','synthetic-old-untouched'));await ses.cookies.set(cookie('updated','synthetic-old-updated'));}
else {const old=await ses.cookies.get({url});assert.equal(old.find(x=>x.name==='untouched')?.value,'synthetic-old-untouched');assert.equal(old.find(x=>x.name==='updated')?.value,phase==='upgrade'?'synthetic-old-updated':'synthetic-new-updated');if(phase==='upgrade'){await ses.cookies.set(cookie('updated','synthetic-new-updated'));await ses.cookies.set(cookie('fresh','synthetic-fresh'));}else assert.equal(old.find(x=>x.name==='fresh')?.value,'synthetic-fresh');}
await ses.cookies.flushStore();console.log(JSON.stringify({phase,storagePath:ses.storagePath,ok:true}));app.quit();}).catch(e=>{console.error(e.message);app.exit(1)});`);
async function run(binary,phase){
 return await new Promise((ok,no)=>{
  const p=spawn(binary,[script,'--qa-profile='+profile,'--qa-phase='+phase],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let out='';p.stdout.on('data',b=>out+=String(b));p.stderr.resume();
  const t=setTimeout(()=>{p.kill();no(Error('timeout '+phase))},35000);
  p.on('error',e=>{clearTimeout(t);no(e)});p.on('exit',c=>{clearTimeout(t);if(c!==0)return no(Error(phase+' failed '+c));try{ok(JSON.parse(out.trim().split('\n').at(-1)))}catch(e){no(e)}});
 });
}
function inspect(storage){const dbPath=[join(storage,'Network','Cookies'),join(storage,'Cookies')].find(p=>existsSync(p));assert.ok(dbPath,'Chromium cookie database absent in both supported locations');const db=new DatabaseSync(dbPath,{readOnly:true});try{return db.prepare('select name,length(value) as plainBytes,length(encrypted_value) as encryptedBytes from cookies order by name').all()}finally{db.close()}}
try{
 const before=await getCurrentFuseWire(exe);results.originalCookieFuse=before[1];assert.equal(before[1],48);
 const old=await run(exe,'old');results.before=inspect(old.storagePath);assert.ok(results.before.every(r=>r.plainBytes>0&&r.encryptedBytes===0));
 const dist=resolve(dirname(require.resolve('electron/package.json')),'dist');
 const executable=relative(dist,exe);
 assert.ok(!isAbsolute(executable)&&!executable.startsWith('..'+sep));
 cpSync(dist,copy,{recursive:true,preserveTimestamps:true,verbatimSymlinks:true});const trial=join(copy,executable);
 await flipFuses(trial,{version:FuseVersion.V1,[FuseV1Options.EnableCookieEncryption]:true,resetAdHocDarwinSignature:process.platform==='darwin'});let wire=await getCurrentFuseWire(trial);assert.equal(wire[1],49);results.candidateCookieFuse=wire[1];
 const upgrade=await run(trial,'upgrade');results.after=inspect(upgrade.storagePath);
 assert.ok(results.after.find(r=>r.name==='fresh').encryptedBytes>0&&results.after.find(r=>r.name==='fresh').plainBytes===0);
 assert.ok(results.after.find(r=>r.name==='updated').encryptedBytes>0&&results.after.find(r=>r.name==='updated').plainBytes===0);
 const reopen=await run(trial,'reopen');results.reopened=reopen.ok;
 assert.deepEqual(await getCurrentFuseWire(exe),before);
 console.log(JSON.stringify(results));
}catch(e){results.error=e.message;console.error(e);process.exitCode=1}
finally{const target=realpathSync(scratch),r=relative(base,target);if(!isAbsolute(r)&&!r.includes(sep)&&r.startsWith('silas-cookie-encryption-qa-')){try{rmSync(target,{recursive:true,force:true,maxRetries:3,retryDelay:200})}catch{console.log('Synthetic scratch cleanup pending')}}}
