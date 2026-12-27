import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain, clipboard } from 'electron'
import { pathToFileURL } from 'node:url'
import { Passwords, passwordHost } from '../src/main/passwords'
import { attachPasswords } from '../src/main/bridge-passwords'
import { CH } from '../src/shared/ipc'
import { openVault } from '../src/main/vault'

const HTTPS='https://account.example.test', fixture={login:'synthetic-fixture',password:'test-value-only'}
test('canonical web origin keeps protocol and port, normalizes default ports only',()=>{
 assert.equal(passwordHost(HTTPS+'/login'),HTTPS)
 assert.equal(passwordHost('https://account.example.test:443/login'),HTTPS)
 assert.equal(passwordHost('http://account.example.test:80/'),'http://account.example.test')
 assert.equal(passwordHost(HTTPS+':8443/login'),HTTPS+':8443')
 assert.equal(passwordHost('ftp://account.example.test/'),'')
 assert.equal(passwordHost('data:text/plain,test'),'')
})
test('actual password IPC and vault bind credentials to current origin and retain legacy entries without auto-offering',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'silas-password-origin-qa-')); process.env.SILAS_TEST_DIR=dir
 assert.equal(await openVault(),true)
 // Synthetic legacy hostname record and refusal, in the test-only vault stub.
 writeFileSync(join(dir,'passwords.bin'),'ENC1'+JSON.stringify({pp:{1:[{host:'legacy.example.test',login:'old-fixture',password:'old-test-value',updated:1}]},never:{1:['blocked.example.test']},ll:[]}))
 const passwords=new Passwords();await passwords.load()
 const old=passwords.list(1)[0];assert.equal(old.originBound,false)
 assert.equal(passwords.password(1,'legacy.example.test','old-fixture'),'old-test-value','manual copy remains possible')
 assert.equal(passwords.forHost(1,'legacy.example.test'),null)
 assert.equal(passwords.forHost(1,'https://legacy.example.test'),null)
 assert.deepEqual(passwords.hostLogins(1,'https://legacy.example.test'),[])
 assert.deepEqual(passwords.foreignLogins(2,'https://legacy.example.test'),[])
 assert.equal(passwords.isNever(1,'https://blocked.example.test:8443'),true,'legacy explicit denial retained')
 passwords.save(1,HTTPS,fixture.login,fixture.password)
 assert.equal(passwords.list(1).find(x=>x.host===HTTPS)?.originBound,true)
 const handlers=new Map<string,(...a:any[])=>unknown>();(ipcMain as any).handle=(name:string,fn:any)=>handlers.set(name,fn)
 const profile=(id:number)=>({id,mode:'privacy',strictIsolation:true})
 const owner={}; let chosenId=0; const sent:any[]=[]
 attachPasswords(passwords,{shared:{account:{signedIn:()=>true}},profileByWc:(wc:any)=>wc.profile,bySender:()=>({ui:{webContents:owner},passwordChoice:(id:number)=>{chosenId=id}})} as any,{get:()=>({passwords:true})} as any,{isOpen:()=>true} as any,{find:profile} as any)
 const frame=(url:string,extra:any={})=>({url,origin:passwordHost(url),parent:null,detached:false,...extra})
 let url=HTTPS+'/login';const wc={profile:1,getURL:()=>url,isDestroyed:()=>false,get mainFrame(){return frame(url)},send:(...a:any[])=>sent.push(a)}
 const invoke=(address:string,id=1,extra:any={},top=address)=>handlers.get(CH.passwordForPage)!({sender:{...wc,profile:id,getURL:()=>top},senderFrame:frame(address,extra)})
 assert.deepEqual(invoke(HTTPS+'/login'),{...fixture,origin:HTTPS})
 assert.deepEqual(invoke('https://account.example.test:443/other'),{...fixture,origin:HTTPS})
 assert.equal(invoke('http://account.example.test/login'),null)
 assert.equal(invoke(HTTPS+':8443/login'),null)
 assert.equal(invoke('https://other.example.test/'),null)
 assert.equal(invoke(HTTPS,2),null)
 assert.equal(invoke('https://legacy.example.test/'),null)
 // Existing manual-copy path remains available from local settings only.
 let copied='';(clipboard as any).writeText=(text:string)=>{copied=text}
 const internal=pathToFileURL(join(__dirname,'../startpage','settings.html')).href
 assert.equal(handlers.get(CH.passwordCopy)!({senderFrame:{url:internal}},1,'legacy.example.test','old-fixture'),true)
 assert.equal(copied,'old-test-value')
 copied='';assert.equal(handlers.get(CH.passwordCopy)!({senderFrame:{url:HTTPS}},1,'legacy.example.test','old-fixture'),false)
 assert.equal(copied,'')
 assert.equal(invoke(HTTPS,1,{parent:{}}),null)
 assert.equal(invoke(HTTPS,1,{detached:true}),null)
 assert.equal(invoke(HTTPS,1,{origin:'null'}),null)
 assert.equal(invoke(HTTPS,1,{},'https://other.example.test'),null)
 // Multiple-login chooser is also origin-bound. A stale selection must not send a credential.
 passwords.save(1,HTTPS,'second-fixture','second-test-value')
 assert.deepEqual(invoke(HTTPS),{several:true,origin:HTTPS})
 ;(ipcMain as any).emit(CH.passwordAskChoice,{sender:wc,senderFrame:frame(url)})
 assert.ok(chosenId>0)
 url=HTTPS+':8443/login';(ipcMain as any).emit(CH.passwordChosen,{sender:owner},chosenId,fixture.login)
 assert.equal(sent.length,0)
 url=HTTPS+'/other';(ipcMain as any).emit(CH.passwordAskChoice,{sender:wc,senderFrame:frame(url)})
 ;(ipcMain as any).emit(CH.passwordChosen,{sender:owner},chosenId,fixture.login)
 assert.deepEqual(sent,[[CH.passwordFillChannel,{...fixture,origin:HTTPS}]])
 passwords.rememberGeneration(100,HTTPS,'synthetic-generated')
 assert.equal(passwords.fromGeneration(100,'http://account.example.test','synthetic-generated'),false)
 assert.equal(passwords.fromGeneration(100,HTTPS+':8443','synthetic-generated'),false)
 assert.equal(passwords.fromGeneration(100,HTTPS,'synthetic-generated'),true)
 // Export/restore the synthetic storage in a separate test directory; retain
 // both exact origins and old records without inferring an origin binding.
 process.env.SILAS_TEST_DIR=mkdtempSync(join(tmpdir(),'silas-password-origin-restore-qa-'))
 const restored=new Passwords();await restored.load();restored.restore(passwords.exportData())
 assert.equal(restored.list(1).find(x=>x.host==='legacy.example.test')?.originBound,false)
 assert.equal(restored.password(1,'legacy.example.test','old-fixture'),'old-test-value')
 assert.equal(restored.forHost(1,'https://legacy.example.test'),null)
 assert.equal(restored.list(1).find(x=>x.host===HTTPS)?.originBound,true)
 assert.equal(restored.isNever(1,'https://blocked.example.test:8443'),true)
})
