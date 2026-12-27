import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stableSleepSnapshot, snapshotStillCurrent, readScroll, type SleepPage } from '../src/main/sleep-snapshot'
const normalise = (u:string) => u.startsWith('http') ? u : null
function fixture() {
  let url='http://localhost/one', destroyed=false, loading=false, owned=true, resolve!: (v:unknown)=>void, replies=0
  const page:SleepPage={isDestroyed:()=>destroyed,isLoadingMainFrame:()=>loading,getURL:()=>url,getTitle:()=> 'first',executeJavaScript:()=>{replies++;return new Promise(r=>resolve=r)}}
  return {page,owned:()=>owned,replies:()=>replies,navigate:()=>url='http://localhost/two',close:()=>destroyed=true,start:()=>loading=true,activate:()=>owned=false,reply:(v:unknown)=>resolve(v)}
}
test('sleep snapshot retains exact URL, scroll and title only for current inactive page',async()=>{
 const f=fixture(),pending=stableSleepSnapshot(f.page,f.owned,normalise);f.reply([3.2,400.8]);const r=await pending;assert.deepEqual(r,{rawUrl:'http://localhost/one',url:'http://localhost/one',title:'first',x:3,y:401});assert(snapshotStillCurrent(f.page,f.owned,r!.rawUrl));f.navigate();assert(!snapshotStillCurrent(f.page,f.owned,r!.rawUrl))
})
test('delayed renderer response cannot discard a selected, changed, loading or closed page',async()=>{
 for(const change of ['navigate','close','start','activate'] as const){const f=fixture(),p=stableSleepSnapshot(f.page,f.owned,normalise);f[change]();f.reply([0,5]);assert.equal(await p,null,change)}
 const active=fixture();active.activate();assert.equal(await stableSleepSnapshot(active.page,active.owned,normalise),null);assert.equal(active.replies(),0)
})
test('unresponsive scroll times out and invalid coordinates are bounded',async()=>{
 const f=fixture();assert.deepEqual(await readScroll(f.page,10),{x:0,y:0});const p=readScroll(f.page,100);f.reply([Infinity,NaN]);assert.deepEqual(await p,{x:0,y:0})
})
