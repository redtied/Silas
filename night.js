// The night shift is a miniature illustration. No browser tabs or accounts are opened.
;(()=>{
const canvas=$('#skyline'),ctx=canvas.getContext('2d')
const labels=['Почта','Макет','Код','Музыка','Чат']
const coats=[
 ['#e19353','#f8c178','#b25a38','#ffe4bd'],
 ['#afb4d2','#dde1fc','#70799d','#fff3e7'],
 ['#383654','#555476','#24243d','#ece2ed'],
 ['#e1cfc3','#fff9ec','#9e807c','#fff0e2'],
 ['#93847e','#d1b097','#554451','#ffedcf']
]
const root=$('.cats'),ink='#141428',eyes='#aef3d3'
let time=23*60+30,focus=2,rest=[false,false,false,false,false]
let clock=0,stopped=motion.matches,seen=false,frame=0,last=0,hit=-1,until=0
let palette,stars=[],lights=[],moon,sky,w,h
function box(g,x,y,width,height,colour){
 g.fillStyle=colour;g.fillRect(Math.round(x),Math.round(y),width,height)
}
function line(g,points,colour,thick=1){
 for(let j=1;j<points.length;j++){
  const [x,y]=points[j-1],[u,v]=points[j],n=Math.max(1,Math.abs(x-u),Math.abs(y-v))
  for(let i=0;i<=n;i++)box(g,x+(u-x)*i/n,y+(v-y)*i/n,thick,thick,colour)
 }
}
function disk(g,x,y,r,colour){
 for(let dy=-r;dy<=r;dy++){
  const span=Math.round(Math.sqrt(r*r-dy*dy))
  box(g,x-span,y+dy,span*2+1,1,colour)
 }
}
function city(){
 if(canvas.clientWidth<1||canvas.clientHeight<1)return
 let seed=942
 const rnd=()=>((seed=seed*16807%2147483647)/2147483647)
 w=canvas.width=Math.floor(Math.max(180,canvas.clientWidth/2.5))
 h=canvas.height=Math.round(canvas.clientHeight*w/canvas.clientWidth)
 sky=document.createElement('canvas');sky.width=w;sky.height=h
 const g=sky.getContext('2d'),dawn=time%1440>=300&&time%1440<1080
 palette=dawn?['#252445','#765a89','#ffb18a']:['#0b0d20','#30284f','#88649b']
 const gradient=g.createLinearGradient(0,0,0,h*.84)
 palette.forEach((v,k)=>gradient.addColorStop(k/2,v))
 g.fillStyle=gradient;g.fillRect(0,0,w,h)
 stars=[];lights=[]
 for(let i=0;i<w*.42;i++)stars.push([Math.floor(rnd()*w),Math.floor(rnd()*h*.62),rnd()*6.28])
 moon=[Math.round(w*(w<260?.61:.73)),Math.round(h*(w<260?.29:.235))]
 const [x,y]=moon
 const aura=g.createRadialGradient(x,y,0,x,y,41)
 aura.addColorStop(0,'#ffefe837');aura.addColorStop(1,'#eee4ff00')
 g.fillStyle=aura;g.fillRect(0,0,w,h)
 disk(g,x,y,10,'#fff6dc')
 if(!dawn)disk(g,x+4,y-3,9,'#292442')
 for(let j=0;j<20;j++){
  const a=rnd()*w,b=h*(.22+.35*rnd())
  for(let i=0;i<5;i++)box(g,a+rnd()*16,b+rnd()*3,Math.floor(rnd()*28+2),1,'#d7c6ff12')
 }
 for(let layer=0;layer<3;layer++){
  let a=-2
  while(a<w){
   const ww=Math.floor(6+rnd()*10+layer*5),b=Math.floor(h*(.55+layer*.095-rnd()*.23)),col=['#45365f','#282343','#14152b'][layer]
   box(g,a,b,ww,h,col)
   box(g,a+1,b-2,Math.floor(ww*.4),2,col)
   if(rnd()<.24){
    box(g,a+3,b-9,1,8,col);box(g,a+3,b-10,1,1,'#ef979c')
   }
   for(let v=b+3;v<h*.84;v+=4)for(let k=a+2;k<a+ww-2;k+=4){
    const c=rnd()<.49?'#bbaaff':'#ffc98f'
    g.globalAlpha=rnd()*.54+.12
    if(rnd()<.42)box(g,k,v,2,2,c)
    else if(rnd()<.05)lights.push([k,v,rnd()*9,c])
    g.globalAlpha=1
   }
   a+=ww+Math.floor(rnd()*3)
  }
 }
 // Rooftop aerials, wires and the parapet.
 for(const x of [w*.04,w*.91]){
  const y=Math.round(h*.52)
  box(g,x,y-10,1,60,'#151326');box(g,x-4,y-8,10,1,'#151326');box(g,x-2,y-5,6,1,'#151326')
  for(let i=-38;i<=38;i++)box(g,x+i,y+4+Math.sin(Math.abs(i)*.047)*6,1,1,'#171529')
 }
 const roof=Math.floor(h*.8)
 box(g,0,roof,w,h,'#10101d');box(g,0,roof,w,1,'#b390b5');box(g,0,roof+1,w,3,'#493856')
 for(let a=0;a<w;a+=18){box(g,a,roof+1,1,3,'#29243e');box(g,a+6,roof+5,9,1,'#282039')}
 render()
}
function skyline(){
 ctx.drawImage(sky,0,0)
 for(const [x,y,a] of stars){
  if(Math.hypot(x-moon[0],y-moon[1])<12||y>h*.33)continue
  ctx.globalAlpha=.55+.4*Math.sin(clock*1.6+a*8)
  box(ctx,x,y,1,1,'#fffaff')
  if(a<.14){box(ctx,x-1,y,3,1,'#fffaff');box(ctx,x,y-1,1,3,'#fffaff')}
 }
 ctx.globalAlpha=1
 for(const [x,y,a,c] of lights)if(y<h*.79&&Math.cos(clock*.67+a)>.26)box(ctx,x,y,2,2,c)
 const pos=(clock*.9)%13
 if(pos<1){
  const sx=w*.53-pos*39,sy=5+pos*18
  for(let d=0;d<12;d++){ctx.globalAlpha=(1-d/12)*Math.sin(Math.PI*pos);box(ctx,sx+d,sy-d*.5,1,1,'#f8eaff')}
  ctx.globalAlpha=1
 }
}
function cat(g,i){
 const [fur,shine,shade,cream]=coats[i]
 const t=clock*2.7+i*2.1, asleep=rest[i],purr=i===hit&&clock<until
 const bob=stopped?0:Math.round(Math.sin(t)*.55),tail=Math.round(Math.sin(t*.8)*3)
 g.clearRect(0,0,54,46)
 // Each cat is drawn on its own fixed pixel grid. The lower edge meets the roof.
 if(asleep){
   const lift=Math.round(Math.sin(t*.65)*.7)
   box(g,10,38,33,6,shade);box(g,15,34+lift,23,9-lift,fur)
   box(g,18,32+lift,17,5,shine);box(g,39,39,5,4,fur)
   for(let k=0;k<3;k++)box(g,27+k*4,33+lift,2,4,shade)
   box(g,10,34+lift,15,9,fur);box(g,12,32+lift,11,3,shine)
   for(let x of [10,21]){box(g,x,29+lift,3,6,fur);box(g,x+1,31+lift,1,3,'#ef9f9e')}
   box(g,12,37+lift,4,1,ink);box(g,19,37+lift,4,1,ink)
   box(g,16,39+lift,2,1,'#b46568')
   line(g,[[42,40],[39,43],[25,43],[21,42]],shade,3)
   box(g,20,42,6,2,cream);box(g,10,43,9,2,cream)
   for(let k=0;k<2;k++){
     const x=17+k*7,y=21-k*7+bob
     line(g,[[x,y],[x+3,y],[x,y+3],[x+3,y+3]],'#ebdcff')
   }
   return
 }
 const hop=purr&&!stopped?Math.round(Math.sin(Math.PI*(until-clock)/.74)*5):0
 g.save();g.translate(0,-hop)
 line(g,[[33,41],[39,41],[43,37],[44,31],[42+tail,28],[39+tail,29]],ink,5)
 line(g,[[33,42],[39,42],[44,37],[45,31],[43+tail,29],[40+tail,30]],fur,3)
 box(g,40+tail,29,4,3,cream)
 box(g,16,29,20,15,ink);box(g,17,29,18,14,shade)
 box(g,19,27,14,16,fur);box(g,23,30,6,11,cream)
 box(g,19,42,6,3,cream);box(g,28,42,6,3,cream)
 box(g,20,31,13,2,i===focus?'#d2afff':'#6a648e');box(g,25,32,3,3,'#ffd174')
 g.translate(i===focus?0:Math.sign(focus-i),bob)
 for(const x of [14,31]){
   box(g,x,12,6,10,ink);box(g,x+1,13,4,9,shine);box(g,x+2,15,2,5,'#ffb0ac')
 }
 box(g,14,18,23,13,ink);box(g,12,21,27,8,ink)
 box(g,15,18,21,12,fur);box(g,13,21,25,7,fur);box(g,17,17,17,2,shine)
 for(let k=0;k<3;k++)box(g,21+k*4,18,2,2+(k%2),shade)
 if(i===2){box(g,15,25,4,3,cream);box(g,33,26,4,2,cream)}
 if(i===3){box(g,29,18,6,5,'#da885d');box(g,16,19,5,6,'#53516d')}
 const closed=purr||(!stopped&&(clock+i*.9)%4.4<.17)
 for(const x of [18,29]){
   if(closed){box(g,x,24,4,1,ink);if(purr)box(g,x+1,23,2,1,ink)}
   else {box(g,x,22,4,5,ink);box(g,x+(i===focus?1:focus<i?0:2),23,2,3,i===2?eyes:'#fff8ca');box(g,x+1,22,1,1,'#fff')}
 }
 box(g,23,26,5,3,cream);box(g,25,26,2,1,'#b7576d')
 box(g,10,26,6,1,'#e1c7d7');box(g,35,26,6,1,'#e1c7d7')
 if(i===1){box(g,16,22,7,1,ink);box(g,28,22,7,1,ink);box(g,22,23,7,1,ink)}
 if(purr){
   box(g,22,5,3,2,'#ff97ac');box(g,26,5,3,2,'#ff97ac');box(g,22,7,7,2,'#ff97ac')
   box(g,23,9,5,1,'#ff97ac');box(g,24,10,3,1,'#ff97ac');box(g,25,11,1,1,'#ff97ac')
 }
 g.restore()
}
const pens=labels.map((label,i)=>{
 const b=document.createElement('button')
 b.innerHTML='<canvas aria-hidden="true" width="54" height="46"></canvas><span>'+label+'</span>'
 b.onclick=()=>{
  focus=i;rest[i]=false;hit=stopped?-1:i;until=clock+.74
  update('Вкладка «'+label+'» активна. Остальные можно отправить в сон.')
 }
 root.append(b);return b.querySelector('canvas').getContext('2d')
})
function update(message){
 const n=rest.filter(Boolean).length
 $('#nightCounts').textContent='В памяти '+(5-n)+' / 5'
 $('#clock').textContent=String(Math.floor(time/60)%24).padStart(2,'0')+':'+String(time%60).padStart(2,'0')
 $('#nightTip').textContent=message
 Array.from(root.children).forEach((b,k)=>{
  b.setAttribute('aria-pressed',k===focus);b.classList.toggle('asleep',rest[k])
  b.setAttribute('aria-label',labels[k]+(rest[k]?' — разбудить':k===focus?' — активна':' — выбрать'))
 })
 render()
}
function render(){
 if(!sky)return
 skyline();pens.forEach(cat)
}
function tick(t){
 frame=0
 if(stopped||!seen||document.hidden)return
 if(t-last>77){clock+=Math.min(.1,(t-last)/1000);last=t;render()}
 play()
}
function play(){if(!frame&&seen&&!stopped&&!document.hidden)frame=requestAnimationFrame(tick)}
function freeze(v){
 stopped=v;hit=-1;$('#freeze').textContent=stopped?'Включить анимацию':'Остановить анимацию'
 render();play()
}
$('#freeze').onclick=()=>freeze(!stopped)
motion.addEventListener('change',()=>freeze(motion.matches))
new IntersectionObserver(([e])=>{seen=e.isIntersecting;play()}).observe(canvas)
document.addEventListener('visibilitychange',play)
new ResizeObserver(city).observe(canvas)
$('#skip').onclick=()=>{
 time+=30;rest=rest.map((_,k)=>k!==focus);hit=-1;city()
 update('«'+labels[focus]+'» остаётся открытой. Нажмите на спящего кота, чтобы вернуть его вкладку.')
}
function reset(){
 time=1410;focus=2;hit=-1;rest.fill(false);city();update('Сейчас все пять вкладок в памяти. Активна вкладка «Код».')
}
$('#rewind').onclick=reset
reset();freeze(motion.matches)
})()
