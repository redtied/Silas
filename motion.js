let c=$('#model'), draw
try{draw=renderer(c)}catch(e){console.warn(e)}
if(!draw){c.hidden=true;c=$('#fallback');c.hidden=false;draw=vectorView(c)}
let visible=true,frame=0,last=0,phase=0,age=0,paused=motion.matches
let mx=0,my=0,tx=0,ty=0
function fit(){
 const b=$('#glass').getBoundingClientRect()
 const ss=Math.min(2.5,Math.max(2,devicePixelRatio),1650/Math.max(1,b.width,b.height))
 c.width=Math.floor(b.width*ss);c.height=Math.floor(b.height*ss)
 paint(0);wake()
}
function paint(dt){
 if(!paused){phase+=dt;age+=dt}
 const ease=dt?1-Math.exp(-dt*19):1
 mx+=(tx-mx)*ease;my+=(ty-my)*ease
 const x=paused?0:mx,y=paused?0:my
 const intro=paused?0:Math.pow(Math.max(0,1-age/1.05),4)
 const size=Math.min(c.width*.77,c.height*.81)
 c.style.transform='translate3d('+x*14+'px,'+y*12+'px,0)'
 draw(size,{yaw:-.19-x*.41,pitch:.115+y*.25,roll:-.015,phase,spread:.038*intro})
}
function tick(now){
 frame=0
 if(!visible||document.hidden||paused)return
 const interval=Math.abs(mx-tx)+Math.abs(my-ty)>.005?14:32
 if(now-last>interval){paint(last?Math.min((now-last)/1000,.065):0);last=now}
 wake()
}
function wake(){if(!frame&&visible&&!paused&&!document.hidden)frame=requestAnimationFrame(tick)}
new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;last=0;wake()}).observe($('.hero'))
document.addEventListener('visibilitychange',()=>{last=0;wake()})
new ResizeObserver(fit).observe($('#glass'))
const limit=n=>Math.max(-1,Math.min(1,n))
$('.hero').addEventListener('pointermove',e=>{
 if(e.pointerType==='touch'||paused)return
 const b=$('#glass').getBoundingClientRect()
 tx=limit((e.clientX-b.left-b.width/2)/(.55*b.width))
 ty=limit((e.clientY-b.top-b.height/2)/(.55*b.height))
})
$('.hero').onpointerleave=()=>{tx=ty=0}
function pause(value){
 paused=value
 const title=paused?'Включить анимацию':'Остановить анимацию'
 const el=$('#pause')
 el.title=title;el.setAttribute('aria-label',title)
 el.querySelector('path').setAttribute('d',paused?'M7 5 18 12 7 19Z':'M8 6v12m8-12v12')
 if(paused){tx=ty=mx=my=0;age=2;paint(0)}
 wake()
}
$('#pause').onclick=()=>pause(!paused)
motion.onchange=()=>pause(motion.matches)
fit();pause(paused)
