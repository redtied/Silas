import {spawn} from "node:child_process";
import {mkdtempSync,rmSync,realpathSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,relative,isAbsolute,sep} from "node:path";
import net from "node:net";
import http from "node:http";
import {createSocket} from "node:dgram";
import {readFileSync,existsSync} from "node:fs";
import assert from "node:assert/strict";
// Credentials are provided by the caller in an ephemeral environment variable, never written in this script.
const raw=process.env.SILAS_QA_PROXY;delete process.env.SILAS_QA_PROXY;
if(!raw)throw Error('Missing test proxy');const proxy=new URL(raw);if(proxy.protocol!=='socks5:'||!net.isIP(proxy.hostname)||!proxy.port||!proxy.username||!proxy.password)throw Error('Expected authenticated SOCKS5 endpoint');
const upstream={host:proxy.hostname,port:Number(proxy.port)};
// An independently known egress may differ from the SOCKS server address.
const expectedExit=process.env.SILAS_QA_EXPECTED_EXIT||proxy.hostname;delete process.env.SILAS_QA_EXPECTED_EXIT;if(net.isIP(expectedExit)!==4)throw Error('Expected IPv4 exit required');
const credentials={login:decodeURIComponent(proxy.username),password:decodeURIComponent(proxy.password)};
const profile=mkdtempSync(join(tmpdir(),"silas-real-socks-qa-"));const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sockets=new Set();let available=true,canaryHits=0,canary6Hits=0;const observed=new Set();const dnsNames=['api.ipify.org','api6.ipify.org'];
const canary=http.createServer((q,r)=>{if(q.url==='/favicon.ico'){r.writeHead(204).end();return}canaryHits++;r.end('<title>Direct local canary</title><p>local</p>')});
canary.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))});
const canary6=http.createServer((q,r)=>{if(q.url==='/favicon.ico'){r.writeHead(204).end();return}canary6Hits++;r.end('<title>Direct IPv6 canary</title><p>local v6</p>')});
canary6.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))});
let v6CanaryUrl=null;try{await new Promise((ok,no)=>{canary6.once('error',no);canary6.listen(0,'::1',ok)});v6CanaryUrl='http://[::1]:'+canary6.address().port+'/canary'}catch{}
const relaySockets=new Set();
const shim=net.createServer(client=>{
 if(!available){client.destroy();return}
 const upstreamSocket=net.createConnection(upstream);for(const socket of [client,upstreamSocket]){relaySockets.add(socket);socket.on('error',()=>{client.destroy();upstreamSocket.destroy()});socket.on('close',()=>relaySockets.delete(socket))}
 client.on('close',()=>upstreamSocket.destroy());upstreamSocket.on('close',()=>client.destroy());
 let stage=0,method=null,buf=Buffer.alloc(0),serverHead=Buffer.alloc(0);
 const parse=()=>{try{for(;;){if(stage===0){if(buf.length<2||buf.length<2+buf[1])return;const consumed=2+buf[1];buf=Buffer.from(buf.subarray(consumed));stage=1}if(stage===1){if(method===null)return;if(method===2){if(buf.length<2||buf.length<3+buf[1])return;const len=buf[1],plen=buf[2+len];if(buf.length<3+len+plen)return;const next=Buffer.from(buf.subarray(3+len+plen));buf.fill(0);buf=next}else if(method!==0){stage=3;buf.fill(0);buf=Buffer.alloc(0);return}stage=2}if(stage===2){if(buf.length<5)return;if(buf[3]===3){const n=buf[4];if(buf.length<7+n)return;const hostname=buf.subarray(5,5+n).toString('ascii').toLowerCase();if(dnsNames.includes(hostname))observed.add(hostname)}stage=3;buf.fill(0);buf=Buffer.alloc(0);return}return}}catch{buf.fill(0);buf=Buffer.alloc(0);stage=3}};
 upstreamSocket.on('data',d=>{if(method===null){serverHead=Buffer.concat([serverHead,Buffer.from(d.subarray(0,2))]);if(serverHead.length>=2){method=serverHead[1];serverHead.fill(0);serverHead=Buffer.alloc(0);parse()}}});
 client.on('data',d=>{if(stage>=3)return;if(buf.length+d.length>4096){buf.fill(0);buf=Buffer.alloc(0);stage=3;return}const old=buf;buf=Buffer.concat([old,d]);old.fill(0);parse()});
 client.pipe(upstreamSocket);upstreamSocket.pipe(client);
});
await new Promise(r=>canary.listen(0,'127.0.0.1',r));await new Promise(r=>shim.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+canary.address().port+'/canary';const shimPort=shim.address().port;
const log=join(profile,'network-QA-only.json');const results={};
const reserve=net.createServer();await new Promise(r=>reserve.listen(0,"127.0.0.1",r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const proc=spawn(process.execPath,[resolve("scripts/start-encrypted.mjs"),"--user-data-dir="+profile,"--remote-debugging-address=127.0.0.1","--remote-debugging-port="+port,"--log-net-log="+log,"--net-log-capture-mode=Default"],{stdio:["ignore","pipe","pipe"],windowsHide:true,env:{...process.env}});
proc.stdout.on("data",b=>{for(const l of String(b).split("\n"))if(l.startsWith("[blocker] engine")||l.startsWith("[blocker] filters"))console.log(l.slice(0,200))});proc.stderr.resume();const endpoint="http://127.0.0.1:"+port;let exited=false;proc.on("exit",()=>exited=true);

async function list(){try{return await(await fetch(endpoint+"/json/list",{signal:AbortSignal.timeout(2000)})).json()}catch{return[]}}
async function command(t,method,params={}){const ws=new WebSocket(t.webSocketDebuggerUrl);try{return await new Promise((ok,no)=>{const timeout=setTimeout(()=>no(Error("CDP timeout")),30000);ws.onerror=()=>{clearTimeout(timeout);no(Error("CDP error"))};ws.onopen=()=>ws.send(JSON.stringify({id:1,method,params}));ws.onmessage=m=>{const x=JSON.parse(m.data);if(x.id===1){clearTimeout(timeout);if(x.error||x.result?.exceptionDetails)no(Error("CDP expression failed: "+String(x.error?.message??x.result?.exceptionDetails?.exception?.description??"unknown").split("\n")[0].replace(/\b\d{7,}\b/g,"[redacted]")));else ok(x.result)}}})}finally{ws.close()}}
async function ev(t,expression){const r=await command(t,"Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});return r?.result?.value}
async function target(pred,ready,seconds=50){const end=Date.now()+seconds*1000;while(Date.now()<end){if(exited)throw Error("Browser exited");for(const t of await list())if(pred(t)){try{if(!ready||await ev(t,ready))return t}catch{}}await sleep(600)}throw Error("Target unavailable; "+JSON.stringify((await list()).map(t=>({type:t.type,url:t.url===url?"fixture":t.url.includes("startpage")?"internal-start":t.url.includes("renderer")?"header":t.url.startsWith("http")?"http-other":"other"}))))}
try{
const h=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",60);
const w=await target(t=>/startpage\/welcome\.html/.test(t.url),"typeof bridge !== 'undefined' && typeof S !== 'undefined' && !!S.number");
await ev(w,'bridge.silasConfirmCall(S.number.replace(/\\D/g,"").slice(-4)).then(x=>Boolean(x))');await sleep(3500);
await ev(h,"window.silas.createProfile('Network QA','privacy')");
await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete'",45);
const nav=async address=>ev(h,'window.silas.navigate('+JSON.stringify(address)+')');
await nav(url);await target(t=>t.url===url,"document.title==='Direct local canary'",25);assert.equal(canaryHits,1);const directBaseline=canaryHits;
if(v6CanaryUrl){await nav(v6CanaryUrl);await target(t=>t.url===v6CanaryUrl,"document.title==='Direct IPv6 canary'",25);assert.equal(canary6Hits,1)}
const direct6Baseline=canary6Hits;
await ev(h,"window.silas.newTab()");const start=await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && typeof window.silasStart?.profileSettings==='function'",35);
await ev(start,"(async()=>{const v=await window.silasStart.profiles();window.silasStart.profileSettings(v.activeId)})()");
const editor=await target(t=>t.url.includes('/startpage/profile.html'),"document.readyState==='complete' && typeof S!=='undefined' && !!S.draft",30);
const fields={proxy:{type:'socks5',host:'127.0.0.1',port:shimPort,login:credentials.login},proxyPassword:credentials.password,syncZone:false,geoByCountry:false,syncLanguage:false,hideWebrtc:false};
// Pass credential data as structured arguments, never interpolate it into source text or error logs.
async function saveProxyFixture(target, values){
 const ws=new WebSocket(target.webSocketDebuggerUrl);
 try{return await new Promise((ok,no)=>{
  const finish=(error,result)=>{clearTimeout(timer);ws.onmessage=null;error?no(Error(error)):ok(result)};
  const timer=setTimeout(()=>finish('Synthetic profile save timed out'),30000);
  ws.onerror=()=>finish('Synthetic profile save transport failed');
  ws.onopen=()=>ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:'globalThis'}}));
  ws.onmessage=m=>{
   let x;try{x=JSON.parse(m.data)}catch{return finish('Invalid QA response')}
   if(x.id===1){
    const objectId=x.result?.result?.objectId;
    if(x.error||x.result?.exceptionDetails||!objectId)return finish('Synthetic profile context unavailable');
    ws.send(JSON.stringify({id:2,method:'Runtime.callFunctionOn',params:{objectId,functionDeclaration:'async function(values){Object.assign(S.draft,values);return Boolean(await save())}',arguments:[{value:values}],returnByValue:true,awaitPromise:true}}));
   }else if(x.id===2){
    if(x.error||x.result?.exceptionDetails)return finish('Synthetic profile save failed');
    finish(null,x.result?.result?.value);
   }
  };
 })}finally{ws.close()}
}
const accepted=await saveProxyFixture(editor,fields);assert.equal(accepted,true,'synthetic profile save failed');
credentials.password='';credentials.login='';
await target(t=>t.id!==start.id&&t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete'",45);try{const current=(await list()).find(t=>t.id===editor.id);if(current)await ev(current,'O.closeSmoothly()')}catch{}
async function probeFamily(host,family){
 await nav('https://'+host+'/?format=json');
 const end=Date.now()+25000;while(Date.now()<end){const tabs=await list();const p=tabs.find(t=>t.url.startsWith('https://'+host+'/'));if(p){try{const result=await ev(p,`(()=>{try{const a=JSON.parse(document.body.innerText);return typeof a.ip==='string'?a.ip:null}catch{return null}})()`);if(result&&net.isIP(result)===family)return {ok:true,matchedProvider:result===expectedExit,page:p}}catch{}}if(tabs.some(t=>t.url.includes('/startpage/error.html')&&new URL(t.url).searchParams.get('u')?.includes(host)))break;await sleep(500)}return {ok:false,matchedProvider:false};
}
const four=await probeFamily('api.ipify.org',4);assert.equal(four.ok,true,'real proxied IPv4 unavailable');assert.equal(four.matchedProvider,true,'real IPv4 exit did not match separately verified provider endpoint');assert.ok(observed.has('api.ipify.org'),'SOCKS CONNECT missing DNS hostname');results.ipv4={ok:true,matchedProvider:true,domainForwarded:true};console.log('PASS real authenticated SOCKS5 IPv4; expected exit and hostname forwarded');
const stun=createSocket('udp4');let stunPackets=0;stun.on('message',()=>stunPackets++);await new Promise(r=>stun.bind(0,'127.0.0.1',r));
async function probeRtc(page){stunPackets=0;const port=stun.address().port;const rtc=await ev(page,`(async()=>{const pc=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${port}'}]});let udp=0,total=0;pc.onicecandidate=e=>{if(e.candidate){total++;if(e.candidate.protocol==='udp')udp++}};pc.createDataChannel('qa');try{await pc.setLocalDescription(await pc.createOffer());await new Promise(r=>setTimeout(r,5000));return {udp,total}}finally{pc.close()}})()`);const outcome={...rtc,loopbackStunPackets:stunPackets};assert.equal(stunPackets,0);assert.equal(rtc.udp,0);return outcome}
try{results.rtc=await probeRtc(four.page);console.log('PASS actual protected tab: no direct UDP STUN or UDP candidates even when toggle is off');
 const popupUrl='https://api.ipify.org/?format=json&qa_popup=1';await command(four.page,'Runtime.evaluate',{expression:`window.open(${JSON.stringify(popupUrl)},'qa_proxy_popup','width=400,height=400');true`,userGesture:true,returnByValue:true});
 const popup=await target(t=>t.url===popupUrl&&t.id!==four.page.id,"document.readyState==='complete' && document.body.innerText.includes('ip')",35);const ip=await ev(popup,"JSON.parse(document.body.innerText).ip");assert.equal(ip,expectedExit,'popup exit mismatch');results.popup={exitMatched:true,...await probeRtc(popup)};console.log('PASS actual popup: same proxy exit, zero UDP/STUN');await ev(popup,'window.close();true').catch(()=>{});
}finally{stun.close()}
const six=await probeFamily('api6.ipify.org',6);results.ipv6={ok:six.ok,domainForwarded:observed.has('api6.ipify.org')};console.log('IPv6 via proxy: '+(six.ok?'supported':'not available in this test')+'; SOCKS domain forwarded: '+results.ipv6.domainForwarded);
// Cut only the synthetic local passthrough. Do not disconnect Windows, the provider, or any real profile.
available=false;for(const socket of relaySockets)socket.destroy();await nav(url+'?outage=1');await sleep(8000);assert.equal(canaryHits,directBaseline,'protected page reached local origin directly after simulated transport failure');if(v6CanaryUrl){await nav(v6CanaryUrl+'?outage=1');await sleep(8000);assert.equal(canary6Hits,direct6Baseline,'protected page reached IPv6 loopback origin directly after simulated transport failure')}
results.failure={directCanaryHits:canaryHits-directBaseline,directIPv6CanaryHits:v6CanaryUrl?canary6Hits-direct6Baseline:null,ipv6LocalControl:!!v6CanaryUrl};console.log('PASS actual profile after abrupt transport cut: zero direct IPv4/IPv6 canary hits where available');
available=true;const recovered=await probeFamily('api.ipify.org',4);results.recovery={ok:recovered.ok,matchedProvider:recovered.matchedProvider};assert.equal(recovered.ok,true,'proxy did not recover after transport was restored');assert.equal(recovered.matchedProvider,true);console.log('PASS real provider connection restored');
}catch(e){results.error=String(e.message).replace(/socks5:\/\/[^ ]+/gi,"[redacted]").slice(0,200);console.log("FAIL",results.error);process.exitCode=1}
finally{available=false;for(const socket of [...sockets,...relaySockets])socket.destroy();canary.close();try{canary6.close()}catch{}shim.close();try{const info=await(await fetch(endpoint+"/json/version",{signal:AbortSignal.timeout(2000)})).json();await command(info,"Browser.close")}catch{};await sleep(1000);if(!exited&&proc.pid){spawn("taskkill",["/PID",String(proc.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"});for(let i=0;i<20&&!exited;i++)await sleep(100)};if(exited){
 if(existsSync(log))try{const data=JSON.parse(readFileSync(log,'utf8'));const types=data.constants.logEventTypes;const eventType=types.HOST_RESOLVER_MANAGER_REQUEST,seqType=types.HOST_RESOLVER_MANAGER_TASK_SEQUENCE_CREATED;let cacheOnly=0,networkTasks=0,unknown=0;const names=new Set(Object.entries(types).filter(([n])=>/DNS_TRANSACTION|HOST_RESOLVER_SYSTEM_TASK/.test(n)).map(([,id])=>id));const events=data.events;for(let i=0;i<events.length;i++){const e=events[i];if(e.type===eventType&&e.phase===1&&dnsNames.some(n=>String(e.params?.host??'').includes(n))){const after=events.slice(i+1);const finish=after.findIndex(x=>x.type===eventType&&x.phase===2&&x.source?.id===e.source?.id);const sequence=after.slice(0,finish<0?after.length:finish).find(x=>x.type===seqType&&x.source?.id===e.source?.id);if(!Array.isArray(sequence?.params?.tasks))unknown++;else if(sequence.params.tasks.every(v=>v===4||v===9))cacheOnly++;else networkTasks++}}const explicit=events.filter(e=>names.has(e.type)&&dnsNames.some(n=>JSON.stringify(e.params??{}).includes(n))).length;results.dns={cacheOnly,networkTasks,unknown,explicit};console.log('DNS counts: '+JSON.stringify(results.dns));if(networkTasks||explicit)process.exitCode=1;else if(unknown)console.log('DNS: some resolver events could not be classified; no full DNS claim')}catch{console.log('DNS NetLog analysis unavailable')}else console.log('DNS NetLog unavailable');
 const base=realpathSync(tmpdir());const targetPath=realpathSync(profile);const rel=relative(base,targetPath);if(!isAbsolute(rel)&&!rel.includes(sep)&&rel.startsWith('silas-real-socks-qa-')){try{rmSync(targetPath,{recursive:true,force:true,maxRetries:3,retryDelay:100})}catch{console.log('Synthetic profile cleanup pending')}}}console.log(JSON.stringify(results));}
