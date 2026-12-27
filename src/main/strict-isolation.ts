// Optional strict Privacy policy: an origin boundary, not a fingerprint change.
import type { WebContents, WebFrameMain } from 'electron'

export function originForIsolation(address:unknown):string|undefined {
  if(typeof address!=='string')return
  try{
    const u=new URL(address)
    if(u.protocol==='ws:')u.protocol='http:'
    if(u.protocol==='wss:')u.protocol='https:'
    if(u.protocol==='blob:')return originForIsolation(u.origin)
    return u.protocol==='http:'||u.protocol==='https:' ? u.origin : undefined
  }catch{return}
}
export function topOrigin(frame?:WebFrameMain|null, wc?:WebContents|null):string|undefined{
  try{
    const top=originForIsolation(frame?.top?.url)
    if(top)return top
    return originForIsolation(wc&&!wc.isDestroyed()?wc.getURL():undefined)
  }catch{return}
}
type RequestBoundary={url:string;resourceType:string;initiatorOrigin?:string;frame?:WebFrameMain|null;webContents?:WebContents|null}
export function allowStrictRequest(d:RequestBoundary):boolean{
  // Network requests only. A top-level page may navigate to another origin;
  // no third-party subresources, frames, or unaffiliated background requests.
  if(!/^(https?|wss?|ftp):/i.test(d.url))return true
  const destination=originForIsolation(d.url)
  if(!destination)return false
  if(d.resourceType==='mainFrame')return /^https?:/i.test(d.url)
  if(d.resourceType==='ping')return false
  const initiator=originForIsolation(d.initiatorOrigin)
  const top=topOrigin(d.frame,d.webContents)
  // Reject every known mismatch. A same-origin worker may have no live frame.
  if(top&&top!==destination)return false
  if(d.initiatorOrigin!==undefined&&initiator!==destination)return false
  return !!(top||initiator)
}
export function allowStrictSubframe(url:string, top:string|undefined):boolean{
  if(url==='about:blank'||url==='about:srcdoc')return true
  return !!top&&originForIsolation(url)===top
}
// A separate CSP intersects with, rather than replaces, any server/ad-blocker CSP.
// Same-origin scripts/styles remain usable; external embeds, fetches and form
// submissions are explicitly disallowed. Network and navigation guards add
// coverage for locally cached/worker-produced documents.
export const STRICT_DOCUMENT_CSP=[
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "form-action 'self'",
  "base-uri 'self'",
  "manifest-src 'self'",
].join('; ')
