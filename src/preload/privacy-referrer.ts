import { contextBridge } from 'electron'

/** Network referrers are capped separately in main. A page's explicit link
 * policy may nevertheless put a full cross-origin URL into document.referrer.
 * Minimize that read in the page world, without fabricating a referring site.
 * This is a visible JavaScript limitation, not an engine security boundary. */
export function restrictDocumentReferrer(strict = false): void {
  try {
    contextBridge.executeInMainWorld({args:[strict],func:(strict:boolean)=>{
      const p=Document.prototype
      const desc=Object.getOwnPropertyDescriptor(p,'referrer')
      const rawUrl=Object.getOwnPropertyDescriptor(p,'URL')?.get
      if(!desc?.configurable || !desc.get || !rawUrl)return
      const get=desc.get, NativeURL=URL, call=Reflect.apply
      const origin=Object.getOwnPropertyDescriptor(NativeURL.prototype,'origin')?.get
      const protocol=Object.getOwnPropertyDescriptor(NativeURL.prototype,'protocol')?.get
      if(!origin||!protocol)return
      Object.defineProperty(p,'referrer',{...desc,get:function(this:Document){
        const raw=call(get,this,[])
        if(!raw)return raw
        try{
          const source=new NativeURL(raw),target=new NativeURL(call(rawUrl,this,[]))
          const so=call(origin,source,[]),to=call(origin,target,[])
          const sp=call(protocol,source,[]),tp=call(protocol,target,[])
          if((sp!=='https:'&&sp!=='http:')||(tp!=='https:'&&tp!=='http:')||(sp==='https:'&&tp==='http:'))return ''
          if(so===to)return raw
          return strict?'':so+'/'
        }catch{return ''}
      }})
    }})
  }catch{/* main's actual HTTP policy remains in effect */}
}
