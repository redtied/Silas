import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Sleep } from '../src/main/sleep'
import type { Windows } from '../src/main/windows'
import type { Profiles } from '../src/main/profiles'
import type { Place } from '../src/main/disk'
import type { SleepingTabs } from '../src/main/tabs'
const snap=():SleepingTabs=>({tabList:[{url:'https://fixture.invalid',title:'QA',x:0,y:0}],active:0,sleptAt:Date.now()})
const base=()=>({minutes:0,tabMinutes:0,ceiling:2,cacheCleaning:false})
function fixture(detach:(id:number)=>Promise<SleepingTabs|null>,state:number[],cache:()=>Promise<number>=async()=>0,old:()=>Promise<number>=async()=>0){
 const win={live:()=>[...state],activeProfiles:()=>[1],used:(id:number)=>id,detachTabs:detach,sleepOldTabs:old} as unknown as Windows
 const profiles={find:(id:number)=>({id}),all:()=>state.map(id=>({id}))} as unknown as Profiles
 const place={forget:()=>{},profileCache:cache} as unknown as Place
 return {win,profiles,place}
}
function stop(s:Sleep){clearInterval((s as unknown as {timer:ReturnType<typeof setInterval>}).timer)}
test('one profile sleep transaction at a time; delayed cache check does not clear a woken profile',async()=>{
 let finish!:(s:SleepingTabs)=>void, finishCache!:(n:number)=>void, calls=0, cleared=0;const state=[1,2]
 const f=fixture(()=>{calls++;return new Promise(r=>finish=r)},state,()=>new Promise(r=>finishCache=r))
 const sleep=new Sleep(f.win,f.profiles,f.place,base);sleep.clearCache=async()=>{cleared++}
 try { const a=sleep.sleepNow(2);assert.equal(await sleep.sleepNow(2),false);assert.equal(calls,1);state.pop();finish(snap());assert.equal(await a,true);assert(sleep.collect(2));state.push(2);finishCache(500*1048576);await new Promise(r=>setImmediate(r));assert.equal(cleared,0) } finally {stop(sleep)}
})
test('ceiling skips a nondiscardable profile and tries a different inactive one',async()=>{
 const state=[1,2,3],calls:number[]=[];const f=fixture(async id=>{calls.push(id);if(id===2)return null;state.splice(state.indexOf(id),1);return snap()},state)
 const sleep=new Sleep(f.win,f.profiles,f.place,base)
 try { await sleep.limitLive();assert.deepEqual(calls,[2,3]);assert.deepEqual(state,[1,2]) } finally{stop(sleep)}
})
test('periodic sleep maintenance does not overlap a previous slow sweep',async()=>{
 let done!:(n:number)=>void,calls=0;const f=fixture(async()=>null,[1],async()=>0,()=>{calls++;return new Promise(r=>done=r)})
 const sleep=new Sleep(f.win,f.profiles,f.place,()=>({...base(),tabMinutes:1}));const runner=sleep as unknown as {walk():Promise<void>}
 try {const first=runner.walk();await runner.walk();assert.equal(calls,1);done(0);await first} finally{stop(sleep)}
})
