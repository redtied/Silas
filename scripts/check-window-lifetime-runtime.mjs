import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, existsSync } from 'node:fs'
import { tmpdir, freemem } from 'node:os'
import { join, relative, isAbsolute, sep, resolve } from 'node:path'
import electron from 'electron'
const free=()=>Math.round(freemem()/1048576)
if(free()<750){console.log('BENCHMARK_SKIPPED '+JSON.stringify({reason:'RAM before component test',availableMiB:free()}));process.exit(0)}
const base=realpathSync(tmpdir()),scratch=mkdtempSync(join(base,'silas-window-runtime-')),rel=relative(base,realpathSync(scratch))
if(isAbsolute(rel)||rel.includes(sep)||!rel.startsWith('silas-window-runtime-'))throw Error('invalid QA scratch path')
let proc,guard,stopped=false,exited=false
try{
 const file=join(scratch,'bench.cjs');await build({entryPoints:[resolve('scripts/check-window-lifetime-runtime.ts')],outfile:file,bundle:true,platform:'node',format:'cjs',external:['electron']})
 if(free()<750){console.log('BENCHMARK_SKIPPED '+JSON.stringify({reason:'RAM after bundle',availableMiB:free()}));process.exitCode=0}
 else{
  proc=spawn(electron,[file,scratch,'--user-data-dir='+scratch],{stdio:'inherit',windowsHide:true,detached:process.platform!=='win32'})
  const terminate=()=>{if(exited||!proc.pid)return;stopped=true;if(process.platform==='win32')spawn('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});else try{process.kill(-proc.pid,'SIGTERM')}catch{}}
  guard=setInterval(()=>{if(free()<480&&!stopped){console.log('COMPONENT_RAM_GUARD '+free());terminate()}},500)
  const timer=setTimeout(()=>{if(!stopped){console.log('COMPONENT_TIMEOUT');terminate()}},90000)
  const code=await new Promise((ok,no)=>{proc.once('error',no);proc.once('exit',c=>{exited=true;ok(c)})}).finally(()=>clearTimeout(timer))
  if(stopped)console.log('COMPONENT_STOPPED '+JSON.stringify({availableMiB:free()}));else process.exitCode=code??1
 }
}finally{clearInterval(guard);if(!proc||exited){const p=realpathSync(scratch),r=relative(base,p);if(r===rel&&!isAbsolute(r)&&!r.includes(sep)&&r.startsWith('silas-window-runtime-')&&existsSync(p))rmSync(p,{recursive:true,force:true,maxRetries:3,retryDelay:100})}}
