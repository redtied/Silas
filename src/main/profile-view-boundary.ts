// A profile edit invalidates every renderer prepared from its prior configuration.
export class ProfileViewEpochs {
  private epochs=new Map<number,number>()
  current(profile:number):number{return this.epochs.get(profile)??0}
  advance(profile:number):number{const next=this.current(profile)+1;this.epochs.set(profile,next);return next}
  matches(profile:number,epoch:number):boolean{return this.current(profile)===epoch}
}
export function reloadAddress(current:string,requested:string|undefined,last:string|undefined,failed:string|undefined,isStart:(url:string)=>boolean):string {
  // A requested address wins while navigation/proxy preparation is pending.
  for(const candidate of [failed,requested,current,last]){
    if(!candidate)continue
    if(isStart(candidate))return 'start'
    if(/^https?:\/\//i.test(candidate))return candidate
  }
  return 'start'
}
