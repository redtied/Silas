// Preserve the official node_modules Electron: prepare a separate native-encrypted
// development binary. The app itself asks before using an existing cookie store.
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { createReadStream, cpSync, existsSync, lstatSync, mkdtempSync, mkdirSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawn } from 'node:child_process'
const require=createRequire(import.meta.url)
const { flipFuses, getCurrentFuseWire, FuseVersion, FuseV1Options }=require('@electron/fuses')
const original=require('electron')
const version=require('electron/package.json').version
const root=realpathSync(resolve(dirname(require.resolve('../package.json'))))
const dist=resolve(dirname(require.resolve('electron/package.json')),'dist')
const executable=relative(dist,original)
if(isAbsolute(executable)||executable.startsWith('..'+sep))throw new Error('Electron binary outside its installed distribution')
const cacheRoot=join(root,'.silas-dev-runtime')
mkdirSync(cacheRoot,{recursive:true})
if(lstatSync(cacheRoot).isSymbolicLink()||realpathSync(cacheRoot)!==cacheRoot)throw new Error('Unexpected development cache path')
const sourceBinary=process.platform==='darwin'?resolve(dirname(original),'..','Frameworks','Electron Framework.framework','Electron Framework'):original
const hash=createHash('sha256');for await(const chunk of createReadStream(sourceBinary))hash.update(chunk)
const key=version+'-'+process.platform+'-'+process.arch+'-'+hash.digest('hex').slice(0,20)
const cache=join(cacheRoot,key)
const target=join(cache,executable)
async function verified(binary){
  try{return (await getCurrentFuseWire(binary))[FuseV1Options.EnableCookieEncryption]===49}catch{return false}
}
if(!existsSync(cache)){
  const temporary=mkdtempSync(join(cacheRoot,'prepare-'))
  try{
    cpSync(dist,temporary,{recursive:true,preserveTimestamps:true,verbatimSymlinks:true})
    const patched=join(temporary,executable)
    await flipFuses(patched,{version:FuseVersion.V1,[FuseV1Options.EnableCookieEncryption]:true,resetAdHocDarwinSignature:process.platform==='darwin'})
    if(!await verified(patched))throw new Error('Development cookie encryption could not be verified')
    try{renameSync(temporary,cache)}catch(e){if(!await verified(target))throw e}
  }finally{
    if(existsSync(temporary)){
      const rel=relative(realpathSync(cacheRoot),realpathSync(temporary))
      if(!isAbsolute(rel)&&!rel.includes(sep)&&rel.startsWith('prepare-'))rmSync(temporary,{recursive:true,force:true})
    }
  }
}
if(lstatSync(cache).isSymbolicLink()||!await verified(target))throw new Error('Unverified encrypted development runtime; remove only its cache and retry')
console.log('Silas development runtime: native cookie encryption enabled')
const child=spawn(target,[root,...process.argv.slice(2)],{stdio:'inherit',windowsHide:false})
child.once('error',e=>{console.error(e.message);process.exitCode=1})
child.once('exit',code=>{process.exitCode=code??1})
