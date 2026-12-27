
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, openSync, readSync, closeSync } from 'node:fs'
import { join, resolve, relative, posix } from 'node:path'
import vendorLayout from './vendor-layout.cjs'
const require = createRequire(import.meta.url)
const { listPackage, extractFile } = require('@electron/asar')
const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses')

// Verify the actual packaged app, not just the release filename. Paths are explicit.
// Example: node scripts/check-packaged-content.mjs release/win-unpacked dist vendor
const [pack, distArg = 'dist', vendorArg = 'vendor'] = process.argv.slice(2)
if (!pack) throw Error('Usage: check-packaged-content <unpacked-dir> [source-dist] [source-vendor]')
const root=resolve(pack), dist=resolve(distArg), vendor=resolve(vendorArg)
const isMac=root.endsWith('.app')&&existsSync(join(root,'Contents','MacOS','Silas'))
const resources=isMac?join(root,'Contents','Resources'):join(root,'resources')
const asar=join(resources,'app.asar')
if(!lstatSync(asar).isFile())throw Error('Missing app.asar')
const exe=isMac?join('Contents','MacOS','Silas'):existsSync(join(root,'Silas.exe'))?'Silas.exe':'silas'
const { assertVendorLayout, platformHelpers, license } = vendorLayout
const helpers=platformHelpers[isMac?'darwin':exe.endsWith('.exe')?'win32':'linux']
assertVendorLayout(vendor, helpers)
assertVendorLayout(join(resources,'vendor'), helpers)

// Reject an executable interrupted during resource editing, even if its early fuse
// bytes and the separate ASAR look valid. Every raw PE section must fit the file.
if(exe.endsWith('.exe')){
 const executable=join(root,exe), fd=openSync(executable,'r')
 try{
  const header=Buffer.alloc(4096), readBytes=readSync(fd,header,0,header.length,0)
  if(readBytes<64||header.readUInt16LE(0)!==0x5a4d)throw Error('Missing PE DOS header')
  const pe=header.readUInt32LE(60)
  if(pe+24>readBytes||header.readUInt32LE(pe)!==0x4550)throw Error('Invalid PE signature')
  const count=header.readUInt16LE(pe+6), table=pe+24+header.readUInt16LE(pe+20)
  if(!count||table+count*40>readBytes)throw Error('Invalid PE section table')
  const size=lstatSync(executable).size
  for(let i=0;i<count;i++){
   const off=table+i*40, length=header.readUInt32LE(off+16), start=header.readUInt32LE(off+20)
   if(length&&start+length>size)throw Error('Truncated Windows executable')
  }
 }finally{closeSync(fd)}
}

const names=new Set(listPackage(asar).map(n=>n.replace(/\\/g,'/').replace(/^\//,'')))
const read=n=>extractFile(asar,join(...n.split('/')))
const pkg=JSON.parse(read('package.json')), expected=JSON.parse(readFileSync('package.json','utf8'))
if(pkg.version!==expected.version||pkg.main!=='dist/main/index.js')throw Error('Wrong package version or entry point')
const hash=b=>createHash('sha256').update(b).digest('hex')
const equal=(a,b,n)=>{if(hash(a)!==hash(b))throw Error('Packaged file differs: '+n)}
let files=0
function walk(dir){
 for(const e of readdirSync(dir,{withFileTypes:true})){
  const path=join(dir,e.name);if(e.isSymbolicLink())throw Error('Unexpected symlink in source dist')
  if(e.isDirectory())walk(path)
  else if(e.isFile()&&!e.name.endsWith('.map')){const name='dist/'+relative(dist,path).replace(/\\/g,'/');equal(read(name),readFileSync(path),name);files++}
 }
}
walk(dist);if(!files)throw Error('Empty dist')
for(const n of names) if(/(^|\/)(?:\.env[^/]*|\.dev\.vars[^/]*|\.git|ROADMAP\.md|RELEASE-AUDIT\.md)(?:\/|$)/i.test(n))throw Error('Unexpected private content: '+n)
// Resolve required runtime dependencies from the asar itself. Node can search
// nested node_modules and parents; Electron is provided by the runtime.
// Optional platform-specific dependencies are not release blockers.
const seen=new Set()
function locate(from,name){
 if(!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name))throw Error('Invalid npm dependency name: '+name)
 let dir=from
 for(;;){
  if(posix.basename(dir)!=='node_modules'){
   const probe=posix.join(dir,'node_modules',name,'package.json')
   if(names.has(probe))return probe
  }
  if(!dir||dir==='.')return null
  dir=posix.dirname(dir);if(dir==='.')dir=''
 }
}
function requireTree(manifest){
 if(seen.has(manifest))return
 seen.add(manifest);const p=JSON.parse(read(manifest)),dir=manifest==='package.json'?'':posix.dirname(manifest)
 const all={...p.dependencies,...p.peerDependencies}
 for(const name of Object.keys(all)){
  if(name==='electron'||Object.hasOwn(p.optionalDependencies??{},name)||p.peerDependenciesMeta?.[name]?.optional)continue
  const dep=locate(dir,name);if(!dep)throw Error('Missing runtime dependency '+name+' required by '+manifest)
  requireTree(dep)
 }
}
requireTree('package.json')
for(const name of [...helpers, license])equal(readFileSync(join(resources,'vendor',name)),readFileSync(join(vendor,name)),name)
if((await getCurrentFuseWire(isMac?root:join(root,exe)))[FuseV1Options.EnableCookieEncryption]!==49)throw Error('Native cookie encryption fuse disabled')
console.log('Packaged content verified: '+JSON.stringify({version:pkg.version,distFiles:files,dependencies:seen.size-1,asarEntries:names.size,cookieEncryption:true,helper:helpers.join(','),asarSha256:hash(readFileSync(asar))}))
