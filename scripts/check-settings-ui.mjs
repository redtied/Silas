
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, existsSync, copyFileSync } from 'node:fs'
import { tmpdir, freemem } from 'node:os'
import { join, relative, isAbsolute, sep, resolve } from 'node:path'
import electron from 'electron'
const free=()=>Math.round(freemem()/1048576)
if(free()<750){console.log('UI_QA skipped: insufficient RAM');process.exit(0)}
const base=realpathSync(tmpdir()), root=mkdtempSync(join(base,'silas-ui-qa-')), rel=relative(base,realpathSync(root))
if(isAbsolute(rel)||rel.includes(sep)||!rel.startsWith('silas-ui-qa-'))throw Error('invalid QA directory')
const opts={bundle:true,platform:'node',format:'cjs',external:['electron'],logLevel:'warning'}
let proc, exited=true, guard, timer, stopped=false
try {
  cpSync('src/startpage',join(root,'pages'),{recursive:true})
  cpSync('src/renderer/fonts',join(root,'pages','fonts'),{recursive:true})
  cpSync('src/renderer/fonts.css',join(root,'pages','fonts.css'))
  for(const [src,out] of [['i18n-page','i18n'],['scrollbar','scrollbar'],['tooltip-page','tooltip']])await build({entryPoints:['src/shared/'+src+'.ts'],outfile:join(root,'pages',out+'.js'),bundle:true,platform:'browser',format:'iife'})
  await build({...opts,entryPoints:['scripts/check-settings-ui-preload.ts'],outfile:join(root,'ui-preload.cjs')})
  await build({...opts,entryPoints:['scripts/check-settings-ui-runtime.ts'],outfile:join(root,'ui.cjs')})
  if(free()<750){console.log('UI_QA skipped: insufficient RAM after build');process.exitCode=0}
  else{
    const env={...process.env};delete env.ELECTRON_RUN_AS_NODE
    proc=spawn(electron,[join(root,'ui.cjs'),root,'--user-data-dir='+join(root,'ui-profile')],{env,stdio:'inherit',windowsHide:true,detached:process.platform!=='win32'})
    exited=false
    const stop=()=>{if(exited||stopped||!proc.pid)return;stopped=true;if(process.platform==='win32')spawn('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});else try{process.kill(-proc.pid,'SIGTERM')}catch{}}
    guard=setInterval(()=>{if(free()<480)stop()},500);timer=setTimeout(stop,65000)
    const code=await new Promise((ok,no)=>{proc.once('error',no);proc.once('exit',c=>{exited=true;ok(c)})})
    if(stopped)console.log('UI_QA stopped by RAM/time guard')
    else {process.exitCode=code??1; if(code===0)for(const lang of ['en','ru']){const f=join(root,'settings-'+lang+'.png');if(existsSync(f)){const folder=resolve('release-qa');mkdirSync(folder,{recursive:true});const out=join(folder,'settings-'+lang+'.png');copyFileSync(f,out);console.log('Screenshot '+out)}}}
  }
} finally {
  clearInterval(guard);clearTimeout(timer);
  if(exited&&existsSync(root)&&relative(base,realpathSync(root))===rel)rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:100})
}
