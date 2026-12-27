import { test } from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const source=readFileSync('src/startpage/sections-profile.js','utf8')
const body=source.slice(source.indexOf('      const runCheck = async (e, directKind'),source.indexOf('      const checkRow = button'))
const create=new Function('S','dd','directCheck','bridge','refresh','tr',body+'\nreturn runCheck')
const result={ok:true,diagnostic:{ip:'203.0.113.8',ms:12}}
function setup(){
 const dd={id:5,proxy:{type:'http',host:'a.test',port:8080},proxyPassword:undefined as string|undefined,name:'original',proxyGeo:{ip:'198.51.100.1'}}
 const S={draft:dd,startUp:1,profileNumber:5,data:{profile:{proxy:{...dd.proxy}}},source2:'old baseline',checkRow:'',routeCheck:null}
 let resolve:(value:unknown)=>void=()=>{},refreshes=0,calls=0
 const bridge={proxyCheckCall:()=>{calls++;return new Promise(r=>resolve=r)}}
 const run=create(S,dd,false,bridge,async()=>{refreshes++},(key:string,args:unknown)=>key+JSON.stringify(args??''))
 const button={disabled:false,textContent:'Check'}
 return {dd,S,run,button,resolve:()=>resolve(result),refreshes:()=>refreshes,calls:()=>calls}
}
test('actual profile diagnostic UI discards a late result for changed route or draft credentials',async()=>{
 for(const edit of [(x:ReturnType<typeof setup>)=>x.dd.proxy.host='b.test',(x:ReturnType<typeof setup>)=>x.dd.proxyPassword='changed',(x:ReturnType<typeof setup>)=>x.S.startUp++]){
  const x=setup();const pending=x.run({currentTarget:x.button});edit(x);x.resolve();await pending
  assert.equal(x.S.checkRow,'');assert.equal(x.S.source2,'old baseline');assert.equal(x.dd.proxyGeo.ip,'198.51.100.1');assert.equal(x.button.disabled,false);assert.equal(x.refreshes(),0)
 }
})
test('actual profile diagnostic UI displays same-route report without mutating profile or unrelated draft baseline',async()=>{
 const x=setup();const pending=x.run({currentTarget:x.button});x.dd.name='edited';await x.run({currentTarget:x.button});assert.equal(x.calls(),1);x.resolve();await pending
 assert.match(x.S.checkRow,/203\.0\.113\.8/);assert.match(x.S.checkRow,/diagnostic\.unverified/);assert.equal(x.S.source2,'old baseline');assert.equal(x.dd.name,'edited');assert.equal(x.dd.proxyGeo.ip,'198.51.100.1');assert.equal(x.refreshes(),1)
})
