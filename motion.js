let c=$('#model'), draw
try{draw=renderer(c)}catch(e){console.warn(e)}
if(!draw){c.hidden=true;c=$('#fallback');c.hidden=false;draw=vectorView(c)}
const field=$('#field'),g=field.getContext('2d')
let w,h,dpr,visible=true,frame=0,last=0,phase=0,age=0,paused=motion.matches
let mx=0,my=0,tx=0,ty=0
function fit(){
 dpr=Math.min(devicePixelRatio,2)
 const b=$('#glass').getBoundingClientRect()
 const ss=Math.min(2.5,Math.max(2,devicePixelRatio),1650/Math.max(1,b.width,b.height))
 c.width=Math.floor(b.width*ss);c.height=Math.floor(b.height*ss)
 w=field.clientWidth;h=field.clientHeight
 field.width=w*dpr;field.height=h*dpr
 g.setTransform(dpr,0,0,dpr,0,0)
 paint(0);wake()
}
const mobile=matchMedia('(max-width:820px)')
function drawField(t){
 g.clearRect(0,0,w,h)
 const cy=mobile.matches?.74:.49,cx=mobile.matches?.5:.738
 const R=Math.min(w*.51,h*.82)
 const glow=g.createRadialGradient(w*cx,h*cy,0,w*cx,h*cy,R)
 glow.addColorStop(0,'#38374665');glow.addColorStop(.63,'#21212f50');glow.addColorStop(1,'#11111e00')
 g.fillStyle=glow;g.fillRect(0,0,w,h)
 // Each row follows the same swell with a small phase offset.
 const height=mobile.matches?365:h
 const step=w>1500?7:6
 g.fillStyle='#babcd1'
 for(let i=0;i<38;i++){
    const a=i/37
    for(let j=0;j<w+step;j+=step){
      const x=j/w
      const left=Math.exp(-((x-.04)**2)/.024),right=Math.exp(-((x-.97)**2)/.069)
      const wave=Math.sin(x*11+1.6*a+t*.31)*.14+Math.cos(5*x-2*a+t*.22)*.16
      const y=h+height*(-.21+a*.27+wave*.23-left*(.15+.084*Math.sin(3*a+t*.33)) -right*(.53-.25*a+.08*Math.sin(4*a+t*.21))+ .04*Math.sin(x*20-t*.25+a*3))
      g.globalAlpha=(.12+.26*right+.11*left)*(.26+.74*Math.sin(Math.PI*(a*.96+.02)))*(.55+.45*Math.sin(x*25+a*6+t*.36)**2)
      const s=.85+.75*a
      g.fillRect(j+2*Math.sin(i*.27+t*.4),y,s,s)
    }
 }
 g.globalAlpha=1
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
 drawField(phase)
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
if(!motion.matches){
 for(const [i,el] of [...$('.copy').children].entries())el.animate([{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'none'}],{delay:60*i,duration:670,fill:'backwards',easing:'cubic-bezier(.22,1,.36,1)'})
}
fit();pause(paused)
