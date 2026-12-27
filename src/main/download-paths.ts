// Default destinations are stable across renames and profile creation/deletion.
// Custom destinations must not resolve to the same folder (or each other's
// descendants), including spelling/case and existing filesystem aliases.
import { join, resolve, relative, isAbsolute, sep } from 'node:path'
import { existsSync, realpathSync } from 'node:fs'

export const defaultDownloadFolder=(downloadsRoot:string,id:number):string=>join(downloadsRoot,'Silas','Profile-'+id)
function canonical(folder:string):string {
  let path=resolve(folder)
  // Resolve the nearest existing ancestor, so a not-yet-created subfolder in
  // a junction/alias also compares to its real destination.
  const rest:string[]=[]
  while(!existsSync(path)) {
    const parent=resolve(path,'..')
    if(parent===path)break
    rest.unshift(relative(parent,path)); path=parent
  }
  if(existsSync(path))path=realpathSync(path)
  path=resolve(path,...rest)
  return process.platform==='win32'||process.platform==='darwin'?path.toLowerCase():path
}
const includes=(parent:string,child:string):boolean=>{
  const rel=relative(parent,child)
  return rel==='' || (!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))
}
export function downloadsConflict(a:string,b:string):boolean {
  try {
    if(!isAbsolute(a)||!isAbsolute(b))return true
    const aa=canonical(a),bb=canonical(b)
    return includes(aa,bb)||includes(bb,aa)
  } catch{return true}
}


export function usesAnotherDefaultFolder(folder:string,downloadsRoot:string,id:number):boolean {
  try {
    const target=canonical(folder),base=canonical(join(downloadsRoot,'Silas'))
    if(includes(target,base))return true
    if(!includes(base,target))return false
    const component=relative(base,target).split(sep)[0]
    const match=/^profile-(\d+)$/i.exec(component)
    return !!match&&Number(match[1])!==id
  }catch{return true}
}
