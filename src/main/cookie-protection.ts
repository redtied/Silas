// Verify Electron's documented V1 cookie encryption fuse before opening a profile.
// Read in bounded chunks (including a universal macOS framework's slices); do not
// change any executable or inspect a cookie database on startup.
import { createReadStream, existsSync, lstatSync, mkdirSync, openSync, writeFileSync, fsyncSync, closeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { readBoundedSync } from './read-bounded'

const sentinel=Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX') // @electron/fuses V1 wire marker
const markerName='.silas-cookie-encryption-v1'
const markerContents='silas-cookie-encryption-v1\n'
export async function cookieFuseEnabled(chunks:AsyncIterable<Buffer>):Promise<boolean>{
  let tail=Buffer.alloc(0), seen=false, all=true
  for await(const chunk of chunks){
    const data=Buffer.concat([tail,chunk])
    // Keep an incomplete sentinel/wire in the overlap, but never count a
    // complete occurrence twice.
    let start=0, index:number
    while((index=data.indexOf(sentinel,start))!==-1){
      const offset=index+sentinel.length
      if(offset+4>data.length)break
      seen=true
      if(data[offset]!==1||data[offset+1]<2||data[offset+3]!==49)all=false
      start=offset+4
    }
    const cut=Math.max(start,data.length-sentinel.length-3)
    tail=Buffer.from(data.subarray(cut))
  }
  return seen&&all
}
export function fuseBinary(executable:string, platform:string):string{
  return platform==='darwin' ? resolve(dirname(executable),'..','Frameworks','Electron Framework.framework','Electron Framework') : executable
}
export async function nativeCookieEncryption(executable:string, platform:string):Promise<boolean>{
  try{return await cookieFuseEnabled(createReadStream(fuseBinary(executable,platform),{highWaterMark:1024*1024}) as AsyncIterable<Buffer>)}catch{return false}
}
export function cookieProtectionMarker(dir:string):'none'|'protected'|'invalid'{
  const path=join(dir,markerName)
  try{
    const stat=lstatSync(path)
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==Buffer.byteLength(markerContents))return 'invalid'
  }catch(e){return (e as NodeJS.ErrnoException).code==='ENOENT'?'none':'invalid'}
  try{return readBoundedSync(path,Buffer.byteLength(markerContents),true).toString('utf8')===markerContents?'protected':'invalid'}
  catch{return 'invalid'}
}
export function existingBrowserData(dir:string):boolean{
  return ['Partitions','profiles.json','Network/Cookies','Cookies'].some(name=>existsSync(join(dir,name)))
}
export function reserveCookieProtection(dir:string):void{
  mkdirSync(dir,{recursive:true})
  const fd=openSync(join(dir,markerName),'wx',0o600)
  try{writeFileSync(fd,markerContents,'utf8');fsyncSync(fd)}finally{closeSync(fd)}
}
export type CookieStartupDecision='allow'|'block'|'mark'|'confirm'
export function cookieStartupDecision(packaged:boolean,enabled:boolean,vault:boolean,marker:'none'|'protected'|'invalid',existing:boolean):CookieStartupDecision{
  if(marker==='invalid'||(packaged&&!enabled)||(marker==='protected'&&!enabled)||(enabled&&!vault))return 'block'
  if(!enabled||marker==='protected')return 'allow'
  return existing?'confirm':'mark'
}
