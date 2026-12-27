
import { spawn } from 'node:child_process'
import { freemem } from 'node:os'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { relative, resolve, isAbsolute, sep } from 'node:path'
const free=()=>Math.round(freemem()/1048576)
if(free()<850){console.log('BUILD_QA skipped: insufficient RAM');process.exit(0)}
const root=realpathSync(process.cwd()), parent=resolve(root,'release-qa')
mkdirSync(parent,{recursive:true})
if(relative(root,realpathSync(parent))!=='release-qa')throw Error('Unexpected QA folder')
const target='release-qa/build-'+randomUUID()
const out=resolve(root,target);if(existsSync(out)||isAbsolute(relative(root,out))||relative(root,out).split(sep)[0]!=='release-qa')throw Error('Unexpected output')
const env={...process.env,SILAS_QA_BUILD_DIR:target}
const proc=spawn(process.execPath,['scripts/build.mjs'],{env,stdio:'inherit',windowsHide:true,detached:process.platform!=='win32'})
let stopped=false,exited=false
const stop=reason=>{if(stopped||exited||!proc.pid)return;stopped=true;console.log('BUILD_QA stopped: '+reason);if(process.platform==='win32')spawn('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});else try{process.kill(-proc.pid,'SIGTERM')}catch{}}
const guard=setInterval(()=>{if(free()<480)stop('RAM guard')},500), timer=setTimeout(()=>stop('timeout'),120000)
const code=await new Promise((ok,no)=>{proc.once('error',no);proc.once('exit',c=>{exited=true;ok(c)})}).finally(()=>{clearInterval(guard);clearTimeout(timer)})
if(!stopped&&code===0&&['main/index.js','preload/ui.js','renderer/index.html','renderer/ctx.html','startpage/settings.html'].every(f=>existsSync(resolve(out,f)))) console.log('BUILD_QA PASS '+out)
else if(!stopped)process.exitCode=code||1
