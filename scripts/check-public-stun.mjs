
import { build } from 'esbuild'
import { mkdtempSync, rmSync, realpathSync, mkdirSync } from 'node:fs'
import { tmpdir, freemem } from 'node:os'
import { resolve,join,relative,isAbsolute,sep } from 'node:path'
import { spawn } from 'node:child_process'
import electron from 'electron'
const free=()=>Math.round(freemem()/1048576)
if(free()<750){console.log('SKIP: available RAM '+free()+' MiB (<750)');process.exit(3)}
const base=realpathSync(tmpdir()), tmp=mkdtempSync(join(base,'silas-public-stun-qa-'))
const rel=relative(base,realpathSync(tmp));if(!rel||isAbsolute(rel)||rel.startsWith('..'+sep)||!rel.startsWith('silas-public-stun-qa-'))throw Error('Invalid temporary folder')
try{
 const file=join(tmp,'test.cjs'), data=join(tmp,'data');mkdirSync(data)
 await build({entryPoints:[resolve('scripts/check-public-stun-runtime.ts')],outfile:file,bundle:true,platform:'node',format:'cjs',external:['electron']})
 let reason=''
 const status=await new Promise((ok,no)=>{
  const p=spawn(electron,[file,data],{stdio:'inherit',windowsHide:true})
  const stop=()=>{if(p.exitCode!==null||p.signalCode!==null)return; if(process.platform==='win32'){spawn('taskkill',['/PID',String(p.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}else p.kill()}
  const timer=setTimeout(()=>{reason='timeout';stop()},40000)
  const guard=setInterval(()=>{if(free()<480&&!reason){reason='RAM guard';stop()}},700)
  p.once('error',e=>{clearTimeout(timer);clearInterval(guard);no(e)})
  p.once('exit',code=>{clearTimeout(timer);clearInterval(guard);ok(code??1)})
 })
 await new Promise(r=>setTimeout(r,500))
 if(reason){console.log('STOPPED: '+reason);process.exitCode=3}
 else {process.exitCode=status}
}finally{rmSync(tmp,{recursive:true,force:true,maxRetries:5,retryDelay:150})}
