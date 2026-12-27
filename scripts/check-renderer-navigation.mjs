
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, existsSync } from 'node:fs'
import { tmpdir, freemem } from 'node:os'
import { join, relative, isAbsolute, sep, resolve } from 'node:path'
import electron from 'electron'
const free=()=>Math.round(freemem()/1048576)
if(free()<750){console.log('NAV_QA skipped: insufficient RAM');process.exit(0)}
const base=realpathSync(tmpdir()),root=mkdtempSync(join(base,'silas-nav-qa-')),rel=relative(base,realpathSync(root))
if(isAbsolute(rel)||rel.includes(sep)||!rel.startsWith('silas-nav-qa-'))throw Error('invalid QA scratch path')
const env={...process.env};delete env.ELECTRON_RUN_AS_NODE
let proc,exited=true,stopped=false
async function launch(exe,args,timeout){
 if(free()<750){console.log('NAV_QA skipped: insufficient RAM');return false}
 proc=spawn(exe,args,{env,stdio:'inherit',windowsHide:true,detached:process.platform!=='win32'});exited=false;stopped=false
 const stop=()=>{if(exited||stopped||!proc.pid)return;stopped=true;if(process.platform==='win32')spawn('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});else try{process.kill(-proc.pid,'SIGTERM')}catch{}}
 const guard=setInterval(()=>{if(free()<480)stop()},500),timer=setTimeout(stop,timeout)
 const code=await new Promise((ok,no)=>{proc.once('error',no);proc.once('exit',c=>{exited=true;ok(c)})}).finally(()=>{clearInterval(guard);clearTimeout(timer)})
 if(stopped){console.log('NAV_QA stopped by RAM/time guard');return false}
 if(code!==0){process.exitCode=code??1;return false}
 return true
}
try{
 const vite="import { build } from 'vite';import { svelte } from '@sveltejs/vite-plugin-svelte';import {resolve} from 'node:path';await build({root:'src/renderer',base:'./',plugins:[svelte()],build:{outDir:process.argv[1],emptyOutDir:true,rollupOptions:{input:{index:resolve('src/renderer/index.html'),ctx:resolve('src/renderer/ctx.html')}}},logLevel:'warn'})"
 if(await launch(process.execPath,['--input-type=module','-e',vite,join(root,'pages')],90000)){
  const opts={bundle:true,platform:'node',format:'cjs',external:['electron'],logLevel:'warning'}
  await build({...opts,entryPoints:['scripts/check-renderer-navigation-preload.ts'],outfile:join(root,'preload.cjs')})
  await build({...opts,entryPoints:['scripts/check-renderer-navigation-runtime.ts'],outfile:join(root,'driver.cjs')})
  await launch(electron,[join(root,'driver.cjs'),root,'--user-data-dir='+join(root,'profile')],65000)
 }
}finally{if(exited&&existsSync(root)&&relative(base,realpathSync(root))===rel)rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:100})}
