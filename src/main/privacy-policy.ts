// Browser-enforced data minimization. Deny high-risk features rather than
// impersonating another device or hiding browser diagnostics.
import type { Session } from 'electron'
import { STRICT_DOCUMENT_CSP, originForIsolation } from './strict-isolation'
import { setStrictProfileGuard } from './proxy-routing'

const COMMON_DENY = ['accelerometer','gyroscope','magnetometer','compute-pressure','local-fonts','usb','serial','hid','bluetooth','midi','browsing-topics'] as const
const HIGH_UA = new Set([
  'sec-ch-ua-platform-version','sec-ch-ua-full-version-list','sec-ch-ua-arch','sec-ch-ua-bitness',
  'sec-ch-ua-model','sec-ch-ua-full-version','sec-ch-ua-wow64','sec-ch-ua-form-factors',
])
export function isHighEntropyUAHeader(name: string): boolean { return HIGH_UA.has(name.toLowerCase()) }
export function stripHighEntropyUAHeaders<T>(headers: Record<string,T>): void {
  for (const k of Object.keys(headers)) if (isHighEntropyUAHeader(k)) delete headers[k]
}

/** Cap outgoing Referer at strict-origin-when-cross-origin, without creating
 * a referrer when the site/browser opted to send none. Same-origin referrer
 * paths remain available for ordinary navigation and CSRF checks. */
export function minimizeReferrer(headers: Record<string,string|string[]>, destination: string): void {
  const keys = Object.keys(headers).filter(k=>k.toLowerCase()==='referer')
  if (!keys.length) return
  const key=keys[0]
  const raw=headers[key]
  if(keys.length!==1 || (Array.isArray(raw) && raw.length!==1)){ for(const k of keys) delete headers[k]; return }
  try {
    const source=new URL(Array.isArray(raw)?raw[0]:raw), target=new URL(destination)
    if (!['http:','https:'].includes(source.protocol) || !['http:','https:'].includes(target.protocol) || (source.protocol==='https:' && target.protocol==='http:')) {
      delete headers[key];return
    }
    if(source.origin!==target.origin) headers[key]=source.origin+'/'
    else if(source.username || source.password || source.hash){
      source.username='';source.password='';source.hash='';headers[key]=source.href
    }
  }catch{delete headers[key]}
}

// Permissions-Policy is a Structured Fields dictionary. Chromium ignores the
// *entire* dictionary on malformed syntax, so blindly appending denials can
// allow a hostile response to cancel browser protections. Validate the common
// grammar and fail closed for malformed/unrecognized policy syntax.
const SENSITIVE_FALLBACK = ['camera','microphone','geolocation','display-capture','clipboard-read','payment','fullscreen']
function splitMembers(values: string[]): { members: string[]; valid: boolean } {
  const members: string[] = []
  let valid = true, count = 0
  for (const value of values) {
    if (!/^[\x20-\x7e\t]*$/.test(value)) valid=false
    if (!value.trim()) continue
    if ((count += value.length) > 32768) return { members, valid:false }
    let quoted = false, escaped = false, depth = 0, start = 0
    for (let i=0;i<value.length;i++) {
      const c=value[i]
      if (escaped) { if (c!=='"'&&c!=='\\') valid=false; escaped=false; continue }
      if (quoted) { if(c==='\\') escaped=true; else if(c==='"') quoted=false; continue }
      if(c==='"') quoted=true
      else if(c==='(') { if(++depth>1) valid=false }
      else if(c===')') { if(--depth<0) valid=false }
      else if(c===','&&depth===0) { members.push(value.slice(start,i).trim());start=i+1 }
      else if(c==='\r'||c==='\n'||c==='\0') valid=false
    }
    if(quoted||escaped||depth!==0) valid=false
    members.push(value.slice(start).trim())
  }
  return {members,valid}
}
const nameOf = (member: string): string | undefined => /^([a-z][a-z0-9_-]*)\s*=/.exec(member)?.[1]
// Policy allowlists typically use *, a parenthesized sequence of tokens or
// quoted origins, optionally followed by report-to parameters. Reject uncertain
// syntax rather than reinterpret it as permission to disclose.
function validMember(member: string): boolean {
  // RFC Structured Fields: no whitespace around an assignment, inner-list
  // separators are SP (not tabs), and strings only have printable ASCII.
  const name=/^([a-z][a-z0-9_-]*)=/.exec(member)?.[1]
  if(!name)return false
  let value=member.slice(name.length+1)
  const token=/^(?:[a-zA-Z*][a-zA-Z0-9.*_:/-]*|\?[01]|"(?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\["\\])*")/
  const params=/^(?:; *[a-z][a-z0-9_-]*(?:=(?:[a-zA-Z*][a-zA-Z0-9.*_:/-]*|\?[01]|"(?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\["\\])*"))?)*$/
  if(value.startsWith('(')){
    const end=value.lastIndexOf(')')
    if(end<0)return false
    let list=value.slice(1,end).replace(/^ +| +$/g,'')
    while(list){const m=token.exec(list);if(!m)return false;list=list.slice(m[0].length);if(list&&!/^ /.test(list))return false;list=list.replace(/^ +/,'')}
    value=value.slice(end+1)
  }else{
    const m=token.exec(value);if(!m)return false;value=value.slice(m[0].length)
  }
  return params.test(value)
}

type Headers = NonNullable<Electron.HeadersReceivedResponse['responseHeaders']>
// A site may opt in to a more revealing document default. Keep its stricter
// policy when possible and cap only the weaker default; individual element
// policies may still affect the destination DOM's document.referrer.
export function capDefaultReferrerPolicy(headers: Headers): Headers {
  const out={...headers}
  const keys=Object.keys(out).filter(k=>k.toLowerCase()==='referrer-policy')
  const known=new Set(['no-referrer','same-origin','strict-origin','strict-origin-when-cross-origin','origin','origin-when-cross-origin','no-referrer-when-downgrade','unsafe-url'])
  const tokens=keys.flatMap(k=>Array.isArray(out[k])?out[k]:[out[k]]).flatMap(v=>String(v).split(',')).map(v=>v.trim().toLowerCase()).filter(v=>known.has(v))
  const last=tokens.at(-1)
  if(last && ['no-referrer','same-origin','strict-origin','strict-origin-when-cross-origin'].includes(last)) return out
  for(const key of keys) delete out[key]
  out['Referrer-Policy']=[last==='origin'?'strict-origin':'strict-origin-when-cross-origin']
  return out
}

/** Append a restrictive policy; do not strip existing site policies, CSP, or cookies. */
export function addPrivacyPolicy(headers: Headers, nativePrivacy: boolean): Headers {
  const out = { ...headers }
  const policies: string[] = []
  for (const key of Object.keys(out)) if (key.toLowerCase() === 'permissions-policy') {
    const existing = out[key]
    if (Array.isArray(existing)) policies.push(...existing)
    else if (typeof existing === 'string') policies.push(existing)
    delete out[key]
  }
  const denied = [...COMMON_DENY, ...(nativePrivacy ? ['ch-ua-high-entropy-values'] : [])]
  const parsed = splitMembers(policies)
  const valid = parsed.valid && parsed.members.every(validMember)
  // On malformed input Chromium would drop all declarations. Preserve the
  // names of declared restrictions as denials and keep our mandatory policy.
  const mandatory=new Set<string>(denied)
  const final = valid ? [[...parsed.members.filter(member=>!mandatory.has(nameOf(member)!)), ...denied.map(name=>name+'=()')].join(', ')] : [[...new Set([...denied, ...SENSITIVE_FALLBACK, ...parsed.members.map(nameOf).filter((x): x is string => !!x)])].map(name=>name+'=()').join(', ')]
  out['Permissions-Policy'] = final
  return nativePrivacy ? capDefaultReferrerPolicy(out) : out
}

type BlockerFilter = (details: Electron.OnHeadersReceivedListenerDetails, callback: (response: Electron.HeadersReceivedResponse) => void) => void
type RequestFilter = (details: Electron.OnBeforeSendHeadersListenerDetails, callback: (response: Electron.BeforeSendResponse) => void) => void
const states = new WeakMap<Session,{ nativePrivacy: boolean; strict: boolean; blocker?: BlockerFilter; requestFilter?: RequestFilter }> ()
function stateFor(ses: Session) {
  let state = states.get(ses)
  if (!state) { state = {nativePrivacy: false, strict:false}; states.set(ses,state) }
  return state
}
function install(ses: Session) {
  const state = stateFor(ses)
  ses.webRequest.onHeadersReceived({urls:['http://*/*','https://*/*']}, (details, callback) => {
    const next = (response: Electron.HeadersReceivedResponse) => {
      if (response.cancel || (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame')) { callback(response); return }
      const headers=addPrivacyPolicy(response.responseHeaders ?? details.responseHeaders ?? {},state.nativePrivacy)
      if(state.strict){
        const keys=Object.keys(headers).filter(k=>k.toLowerCase()==='content-security-policy')
        const existing=keys.flatMap(k=>Array.isArray(headers[k])?headers[k]:[String(headers[k])])
        for(const k of keys) delete headers[k]
        headers['Content-Security-Policy']=[...existing,STRICT_DOCUMENT_CSP]
        // A restrictive document default; explicit per-link DOM behavior is a
        // Chromium boundary documented separately.
        for(const k of Object.keys(headers))if(k.toLowerCase()==='referrer-policy')delete headers[k]
        headers['Referrer-Policy']=['no-referrer']
      }
      callback({ ...response, responseHeaders:headers })
    }
    if (state.blocker) state.blocker(details, next)
    else next({})
  })
}
function installRequest(ses: Session) {
  const state = stateFor(ses)
  ses.webRequest.onBeforeSendHeaders({urls:['<all_urls>']}, (details, callback) => {
    const next = (response: Electron.BeforeSendResponse) => {
      if (response.cancel || !state.nativePrivacy) { callback(response); return }
      const headers = { ...response.requestHeaders ?? details.requestHeaders }
      stripHighEntropyUAHeaders(headers)
      minimizeReferrer(headers, details.url)
      if(state.strict)for(const key of Object.keys(headers))if(key.toLowerCase()==='referer'&&originForIsolation(headers[key])!==originForIsolation(details.url))delete headers[key]
      callback({ ...response, requestHeaders: headers })
    }
    if (state.requestFilter) state.requestFilter(details,next)
    else next({})
  })
}
export function attachPrivacyRequestFilter(ses: Session, filter: RequestFilter | null): void {
  stateFor(ses).requestFilter = filter ?? undefined
  installRequest(ses)
}
// Electron offers only one onHeadersReceived listener. Keep the existing
// ad blocker's CSP/header decisions in the same callback, including cancellations.
export function setPrivacyResponsePolicy(ses: Session, nativePrivacy: boolean, strict=false): void {
  const state=stateFor(ses)
  state.nativePrivacy=nativePrivacy
  state.strict=nativePrivacy&&strict
  setStrictProfileGuard(ses,state.strict)
  install(ses)
  installRequest(ses)
}
export function attachPrivacyResponseFilter(ses: Session, blocker: BlockerFilter): void {
  stateFor(ses).blocker = blocker
  install(ses)
}
