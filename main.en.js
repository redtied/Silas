'use strict'
const $=q=>document.querySelector(q), all=q=>[...document.querySelectorAll(q)]
const motion=matchMedia('(prefers-reduced-motion: reduce)')
const base='https://github.com/redtied/Silas/releases/download/v1.0.3/'
const files=[
 ['Windows','x64 · installer','Silas-1.0.3-win-x64-setup.exe'],
 ['macOS','Apple silicon','Silas-1.0.3-mac-arm64.dmg'],
 ['macOS','Intel','Silas-1.0.3-mac-x64.dmg'],
 ['Linux','AppImage x64','Silas-1.0.3-x86_64.AppImage'],
 ['Linux','.zsync · updates','Silas-1.0.3-x86_64.AppImage.zsync'],
 ['Linux','Debian','Silas-1.0.3-linux-amd64.deb']
]
for(const [os,cpu,path] of files){
 const a=document.createElement('a')
 a.href=base+path
 a.innerHTML=os+'<small>'+cpu+'</small><svg><use href="#down"/></svg>'
 $('.packages').append(a)
}
all('[data-download]').forEach(button=>button.onclick=()=>{menu(false);$('#downloads').showModal()})
$('#installLink').onclick=()=>$('#downloads').close()
$('#downloads').onclick=e=>{
 const d=e.currentTarget, r=d.getBoundingClientRect()
 if(e.target===d&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))d.close()
}
function menu(open){
 $('#links').classList.toggle('open',open);$('#menu').setAttribute('aria-expanded',open)
}
$('#menu').onclick=()=>menu(!$('#links').classList.contains('open'))
$('#links').onclick=()=>menu(false)
const profiles=[
 {name:'Personal',color:'#bba2ff',theme:0,desc:'Personal email and bookmarks. Switch profiles to open another session.'},
 {name:'Work',color:'#a7d0f7',theme:1,desc:'Work accounts stay here, with their own cookies and browsing history.'},
 {name:'Studio',color:'#ffa977',theme:2,desc:'A project profile with its own proxy, theme and extensions.'}
]
let current=0
function renderMotif(canvas=$('#orbit'),theme=profiles[current].theme){
 if(!theme)return
 const ctx=canvas.getContext('2d')
 const small=canvas.id!=='orbit'
 const width=canvas.width=canvas.clientWidth*1.5,height=canvas.height=canvas.clientHeight*1.5
 let seed=9421
 const rnd=()=>((seed=seed*16807%2147483647)/2147483647)
 if(theme===1){
   ctx.translate(width*.5,height*.57);ctx.rotate(-.16)
   for(let i=0;i<(small?860:3200);i++){
     const r=(.04+.75*rnd())*width
     const angle=i%2*Math.PI+7.3*r/width+.75*(rnd()-.5)+.22*rnd()
     const x=r*Math.cos(angle),y=.37*r*Math.sin(angle)+(rnd()-.5)*height*.2
     ctx.fillStyle=i%6?'#ece7ff':'#8c93ff'
     ctx.globalAlpha=.13+rnd()*.87
     ctx.beginPath();ctx.arc(x,y,.4+Math.pow(rnd(),6)*(small?1.6:3.2),0,Math.PI*2);ctx.fill()
   }
 }else{
   ctx.textAlign='center'
   for(let i=0;i<(small?38:86);i++){
     const x=rnd(),y=rnd(),s=10+Math.pow(rnd(),3)*width*(small?.24:.068)
     if(!small&&x>.2&&x<.8&&y>.26&&y<.85)continue
     ctx.fillStyle='rgba(219,219,237,'+(.03+rnd()*(small?.45:.19))+')'
     ctx.filter='blur('+Math.min(7,s*.06)+'px)'
     ctx.font='700 '+s+'px Unbounded'
     ctx.fillText('S',x*width,y*height)
   }
 }
}
new ResizeObserver(()=>renderMotif()).observe($('.viewport'))

const ico=(name)=>'<svg aria-hidden="true"><use href="#'+name+'"/></svg>'
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const labels=['Brig','Galaxy','Steel','Terminal','The Last Supper','School of Athens']
const themeFiles=['brig','galaxy','steel','terminal','last-supper','school-of-athens']
const panel=$('#panel'),who=$('#who')
const avatar=(i)=>'<i class="avatar" style="--color:'+profiles[i].color+'"></i>'
const row=(icon,title,sub,action)=>'<button class="row" data-panel="'+action+'">'+ico(icon)+'<span>'+title+(sub?'<small>'+sub+'</small>':'')+'</span>'+ico('chev')+'</button>'
const profileList=()=>profiles.map((p,i)=>'<button class="row choose" aria-pressed="'+(i===current)+'" data-switch="'+i+'">'+avatar(i)+'<span>'+esc(p.name)+'<small>'+(i===current?'Active in this window':p.temp?'Disposable profile':'Asleep')+'</small></span>'+(i===current?ico('check'):'')+'</button>').join('')
function closePanel(){panel.hidden=true;who.setAttribute('aria-expanded',false)}
function showProfile(i,animate=true){
 current=(i+profiles.length)%profiles.length
 const p=profiles[current]
 $('.stage').style.setProperty('--color',p.color)
 $('.who b').textContent=p.name
 $('#count').textContent=String(current+1).padStart(2,'0')+' / '+String(profiles.length).padStart(2,'0')
 $('#desc').textContent=p.desc
 $('.page').dataset.theme=p.theme
 $('.quick').innerHTML=profiles.slice(0,4).map((obj,k)=>'<button data-switch="'+k+'" aria-pressed="'+(current===k)+'">'+avatar(k)+'<span>'+esc(obj.name)+'</span></button>').join('')+'<button data-panel="create">'+ico('plus')+'Create</button>'
 renderMotif()
 if(animate&&!motion.matches)$('.page').animate([{opacity:.28,transform:'scale(1.035)'},{opacity:1,transform:'none'}],{duration:480,easing:'cubic-bezier(.22,1,.36,1)'})
}
// Create profile form only. Other menus retain their original markup and handlers.
const createColors=['#b59be6','#92dfc5','#78b8ee','#ffb478','#e9a1aa','#a8acba']
function renderCreateProfile(){
 const swatches=createColors.map(color=>'<button type="button" class="profileCreateSwatch" data-create-color="'+color+'" style="--pick:'+color+'" aria-label="Color '+color+'" aria-pressed="false"><span>'+ico('check')+'</span></button>').join('')
 const themes=labels.slice(0,3).map((name,i)=>'<button type="button" class="profileCreateTheme" data-create-theme="'+i+'" aria-pressed="false"><img src="assets/themes/'+themeFiles[i]+'.jpg" alt=""><span>'+name+ico('check')+'</span></button>').join('')
 return '<form id="profileForm" class="profileCreateForm"><div class="profileCreateIdentity"><i id="profileCreateAvatar" class="avatar" aria-hidden="true" style="--color:#92dfc5">P</i><label for="profileCreateName">Profile name<input id="profileCreateName" name="nickname" autocomplete="off" maxlength="24" required pattern=".*\\S.*" value="Profile '+(profiles.length+1)+'"></label></div><div class="profileCreateGroup"><div class="profileCreateLabel">Label color<span id="profileCreateHex">#92DFC5</span></div><div class="profileCreateColors" role="group" aria-label="Label color">'+swatches+'<label title="Custom color" class="profileCreateCustom">'+ico('plus')+'<input type="color" name="labelColor" value="#92dfc5" aria-label="Custom color"></label></div></div><div class="profileCreateGroup"><div class="profileCreateLabel">Theme</div><div class="profileCreateThemes" role="group" aria-label="Profile theme">'+themes+'</div><input type="hidden" name="theme" value="0"></div><button type="submit" class="save profileCreateSave">'+ico('plus')+'Create profile</button></form><p class="profileCreateNote">Demo only. Refreshing resets the changes.</p>'
}
function setupCreateProfile(){
 const form=panel.querySelector('.profileCreateForm')
 const name=form.elements.nickname,color=form.elements.labelColor,theme=form.elements.theme
 function sync(){
  const picked=color.value.toLowerCase(),preview=form.querySelector('#profileCreateAvatar')
  preview.style.setProperty('--color',picked)
  preview.textContent=(Array.from(name.value.trim())[0]||'P').toUpperCase()
  form.querySelector('#profileCreateHex').textContent=picked.toUpperCase()
  form.querySelectorAll('[data-create-color]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.createColor===picked)))
  form.querySelectorAll('[data-create-theme]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.createTheme===theme.value)))
  const custom=form.querySelector('.profileCreateCustom')
  custom.dataset.active=String(!createColors.includes(picked))
  custom.style.setProperty('--pick',picked)
 }
 form.onclick=e=>{
  const b=e.target.closest('button')
  if(!b)return
  if('createColor'in b.dataset){color.value=b.dataset.createColor;sync()}
  else if('createTheme'in b.dataset){theme.value=b.dataset.createTheme;sync()}
 }
 name.addEventListener('input',sync)
 color.addEventListener('input',sync)
 color.addEventListener('change',sync)
 sync()
}
function openPanel(mode='list'){
 const p=profiles[current]
 const names={list:'Profiles',manage:'All profiles',create:'New profile',prefs:'Profile settings',appearance:'Appearance',privacy:'Profile protection',settings:'Silas settings',help:'Browser demo',ai:'AI panels'}
 panel.hidden=false;who.setAttribute('aria-expanded',true)
 const top='<div class="panelTop">'+(mode!=='list'?'<button data-panel="list" aria-label="Back">'+ico('arrow')+'</button><b>'+names[mode]+'</b>':'')+'<button data-dismiss aria-label="Close menu">×</button></div>'
 let body=''
 if(mode==='list'){
 body='<div class="identity">'+avatar(current)+'<span><b>'+esc(p.name)+'</b><small>'+(p.temp?'Disposable profile':'Privacy · no proxy')+'</small></span></div>'+
 row('tune','Profile settings','Appearance, name and color','prefs')+'<hr><div class="tiny mono">PROFILES · '+profiles.length+'</div>'+profileList()+
 row('plus','New profile','','create')+'<button class="row" data-temp><span class="one">1</span>Disposable profile</button><hr>'+
 row('grid','All profiles','','manage')+row('out','Claude and ChatGPT','','ai')+row('tune','Silas settings','','settings')
 }else if(mode==='manage'){
 body=profileList()+row('plus','New profile','','create')+'<button class="row" data-reset>Reset demo</button>'
 }else if(mode==='create'){
 body=renderCreateProfile()
 }else if(mode==='prefs'){
 const fresh=mode==='create'
 body='<form id="profileForm"><label>Name<input name="nickname" autocomplete="off" maxlength="24" required pattern=".*\\S.*" value="'+(fresh?'Profile '+(profiles.length+1):esc(p.name))+'"></label><label>Label color<input type="color" name="labelColor" value="'+(fresh?'#92dfc5':p.color)+'"></label><label>Theme<select name="theme">'+labels.slice(0,3).map((name,i)=>'<option value="'+i+'" '+(i===(fresh?0:p.theme)?'selected':'')+'>'+name+'</option>').join('')+'</select></label><button class="save">'+(fresh?'Create':'Save')+'</button></form><p>Changes apply to this demo only and reset on refresh.</p>'
 }else if(mode==='appearance'){
 body=labels.slice(0,3).map((name,k)=>'<button class="row" data-skin="'+k+'">'+name+(k===p.theme?ico('check'):'')+'</button>').join('')+'<p>Each profile has its own theme. Change the theme, then switch to another profile.</p>'
 }else if(mode==='settings'){
 body=row('tune','Appearance',labels[p.theme],'appearance')+row('grid','All profiles','','manage')+row('shield','Privacy','','privacy')+'<button class="row" data-reset>Reset demo</button>'
 }else if(mode==='privacy'){
 body='<p>Every Silas profile has its own cookies, cache and site storage. One profile can use a proxy while another uses a regular connection.</p><p>This is a UI demo. It does not change your device network settings.</p><a href="#features">Privacy and connections ↓</a>'
 }else if(mode==='ai'){
 body='<p>In Silas Pro, chat panels sit beside the page. Sign in directly to the chosen service. Sign-in is disabled in this demo.</p><a href="#pro">Compare editions ↓</a>'
 }else{
 body='<input id="find" type="search" aria-label="Search the site" placeholder="For example, proxy" autocomplete="off"><div id="results"></div>'
 }
 panel.innerHTML=top+body
 panel.dataset.mode=mode
 if(mode==='help'){
   $('#find').oninput=searchSite
   $('#find').onkeydown=event=>{if(event.key==='Enter')$('#results button')?.click()}
   $('#find').focus({preventScroll:true})
   searchSite()
 }
 panel.scrollTop=0
 if(!motion.matches)panel.animate([{opacity:.45,transform:'translateY(-5px)'},{opacity:1,transform:'none'}],{duration:185})
 if(mode==='create'){setupCreateProfile();panel.querySelector('input').select()}
}
const originals=structuredClone(profiles)
function switchProfile(i){
 const previous=current
 i=(i+profiles.length)%profiles.length
 const next=profiles[i]
 if(i!==previous&&profiles[previous].temp)profiles.splice(previous,1)
 showProfile(profiles.indexOf(next));closePanel()
}
function createProfile(name,color,theme,temp=false){
 profiles.push({name,color,theme,temp,desc:temp?'The disposable profile disappears when you switch.':'A new profile was created in the demo only.'})
 switchProfile(profiles.length-1)
}
$('.window').onclick=e=>{
 const b=e.target.closest('button,a')
 if(!b){if(!panel.contains(e.target))closePanel();return}
 const d=b.dataset
 if(b===who){panel.hidden?openPanel():closePanel()}
 else if(d.panel)openPanel(d.panel)
 else if('dismiss'in d||b.tagName==='A')closePanel()
 else if('switch'in d)switchProfile(+d.switch)
 else if('skin'in d){profiles[current].theme=+d.skin;showProfile(current);closePanel()}
 else if('temp'in d)createProfile('Disposable','#dddded',2,true)
 else if('reset'in d){profiles.splice(0,profiles.length,...structuredClone(originals));showProfile(0);openPanel()}
}
panel.onsubmit=e=>{
 e.preventDefault()
 const form=new FormData(e.target),name=form.get('nickname').trim()
 if(!name)return
 const color=form.get('labelColor'),theme=Number(form.get('theme'))
 if(panel.dataset.mode==='create')createProfile(name,color,theme)
 else {Object.assign(profiles[current],{name,color,theme});showProfile(current);openPanel()}
}
$('#reopen').onclick=()=>{openPanel();$('.window').scrollIntoView({block:'center'})}
$('#prev').onclick=()=>switchProfile(current-1)
$('#next').onclick=()=>switchProfile(current+1)
showProfile(0,false)
if(innerWidth>820)openPanel()
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!$('dialog[open]')){
    menu(false)
    if(!panel.hidden)closePanel()
    else if($('.window').classList.contains('expanded'))expandDemo(false)
 }
})
function expandDemo(on){
 $('.window').classList.toggle('expanded',on)
 document.body.classList.toggle('wide-demo',on)
 const title=on?'Exit expanded demo':'Expand demo'
 $('#expand').title=title;$('#expand').setAttribute('aria-label',title)
 $('#expand path').setAttribute('d',on?'M4 10h6V4m4 0v6h6m0 4h-6v6m-4 0v-6H4':'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6')
}
$('#expand').onclick=()=>expandDemo(!$('.window').classList.contains('expanded'))
panel.addEventListener('click',e=>{if(e.target.closest('a'))expandDemo(false)})

const gallery=$('.gallery'),lightbox=$('#lightbox')
let slide=0
function viewSlide(i){
 slide=(i+labels.length)%labels.length
 const img=lightbox.querySelector('img')
 img.src='assets/themes/'+themeFiles[slide]+'.jpg';img.alt=labels[slide]
 $('#themeTitle').textContent='0'+(slide+1)+' / 06　'+labels[slide]
 if(!lightbox.open)lightbox.showModal()
}
labels.forEach((label,i)=>{
 const b=document.createElement('button')
 b.innerHTML='<img loading="lazy" src="assets/themes/'+themeFiles[i]+'.jpg" alt=""><span>'+label+'</span>'
 b.onclick=()=>viewSlide(i);gallery.append(b)
})
$('#themeBack').onclick=()=>viewSlide(slide-1)
$('#themeForward').onclick=()=>viewSlide(slide+1)
lightbox.onkeydown=e=>{if(e.key==='ArrowRight')viewSlide(slide+1);if(e.key==='ArrowLeft')viewSlide(slide-1)}
all('#pro .periods button').forEach((button,k)=>button.onclick=()=>{
 all('#pro .periods button').forEach(b=>b.setAttribute('aria-pressed',b===button))
 $('#amount').textContent='$'+[5,13,24,45][k]
 $('#term').textContent='For '+button.textContent
})
const index=[]
const exercises={
 'Isolation':['Work domain','Profile rule','Separate session','Pin your work email domain to the Work profile. If you open a link from your personal profile, Silas asks whether you want to switch.','Site rules'],
 'Network and VPN':['Profile','Proxy or VPN','Website','Check the connection in the relevant profile. A successful proxy library test confirms that the server is reachable. To check a specific route, open the profile itself.','Connection check'],
 'Privacy':['Page','Profile settings','Device','Before sharing a diagnostic screenshot, redact your IP, Silas number and personal page addresses. The result applies to the profile in which the check ran.','Connection check'],
 'Fingerprint':['Profile seed','Device values','What the site sees','Check the result in the profile itself: the Fingerprint tab shows the values and the consistency summary before you save. A new seed gives a new set; after saving, the profile’s tabs restart.','Profile fingerprint'],
 'Warm-up':['Site list','Background tabs','History and cookies','If the account must be signed in, do it beforehand: warm-up never signs in. Feed sites such as TikTok or Instagram have a separate preset with longer sessions.','Profile warm-up'],
 'Blocking':['Page request','Filters','Domain exception','Repeat the problematic action after reloading. If the exception did not help, remove it. Check extensions and your network connection.','If a site does not work'],
 'Backups':['Profiles','.silasbackup file','Restore','Choose a settings backup to keep your setup regularly. When moving to another computer, a full backup also includes site data.','Backup'],
 'AI and translation':['Tab','Chosen service','Result','Chat subscriptions and model API access are billed separately. Before translating a private page, consider which service will receive the text.','Page translation'],
 'Extensions':['Extension folder','Profiles','Separate settings','For example, sign in to the same extension with different accounts in two profiles. Each sign-in stores its own data.','Extensions'],
 'Tabs and windows':['Two windows','One profile','Shared session','Signing out in one window may also sign you out in another window of the same profile. To open a link separately, choose Open in another profile from the context menu.','First profile'],
 'Sleep and memory':['Background tab','Timer','Unload page','Tabs and profiles have separate timers. If you are reading help in one tab, other pages in that profile can go to sleep.','Tab sleep']
}
const exampleRows=[
 ['Site sign-in','Separate','Each profile has its own cookies, IndexedDB, local storage, cache and service workers.'],
 ['Bookmarks and history','Separate','Links from your work profile stay in its own history. You can turn history recording off.'],
 ['Proxy and VPN','Configurable','Two profiles can use the same server or different connections.'],
 ['Downloads','Configurable','Set separate folders for the profiles. If they share a folder, their downloaded files end up together on disk.'],
 ['Device characteristics','Partially','In Antidetect mode a profile has its own set: platform, screen, language, time zone, cores, memory and GPU. Fonts, exact rendering and the network stack still come from the host system.'],
 ['Operating system','Shared','All profiles run on the same device. On-disk file protection depends on operating system account permissions.']
]
$('.dataRows').innerHTML=exampleRows.map(([name,group,text])=>'<div><b>'+name+'</b><span>'+group+'</span><p>'+text+'</p></div>').join('')
const keyData=[['New tab','T'],['Close tab','W'],['Reopen closed tab','Shift + T'],['Address bar','L'],['Find on page','F'],['Hard reload','Shift + R'],['Add bookmark','D'],['Downloads','J'],['Reset zoom','0'],['AI panel · Pro','Shift + A']]
function keymap(mac){
 all('#keyOS button').forEach((el,k)=>el.setAttribute('aria-pressed',k===Number(mac)))
 $('.keylist').innerHTML=keyData.map(([label,keys])=>'<div><span>'+label+'</span><kbd>'+(mac?'⌘':'Ctrl')+' + '+keys+'</kbd></div>').join('')
}
keymap(/Mac/.test(navigator.platform))
all('#keyOS button').forEach((el,k)=>el.onclick=()=>keymap(k===1))
const jumpGuide=title=>{
 const match=index.find(([label,,target])=>label===title&&target.id==='manual')
 if(!match)return
 match[3]();match[2].scrollIntoView({block:'start'})
}
$('[data-read=sleep]').onclick=()=>jumpGuide('Tab sleep')
all('[data-try]').forEach(el=>el.onclick=()=>{
 const action=el.dataset.try
 if(action==='switch'){switchProfile(current===1?0:1);openPanel()}
 if(action==='create'){openPanel('create')}
 if(action==='guest'){closePanel();createProfile('Disposable','#dddded',2,true)}
 $('.window').scrollIntoView({block:'center'})
})

function reader(selector,articles){
 const root=$(selector)
 const buttons=document.createElement('div'),page=document.createElement('article')
 buttons.className='topics';root.append(buttons,page)
 const select=i=>{
   const [label,title,...paragraphs]=articles[i]
   Array.from(buttons.children).forEach((b,k)=>b.setAttribute('aria-pressed',k===i))
   page.innerHTML='<span class="mono">[ '+String(i+1).padStart(2,'0')+' / '+String(articles.length).padStart(2,'0')+' ]</span><h3>'+title+'</h3>'+paragraphs.map(p=>'<p>'+p+'</p>').join('')
   if(selector==='#catalog'){
     const [a,b,c,detail,guide]=exercises[label]
     const diagram=document.createElement('div')
     diagram.className='route'
     diagram.innerHTML=[a,b,c].map(x=>'<span>'+x+'</span>').join(ico('arrow'))
     page.querySelector('h3').after(diagram)
     const aside=document.createElement('aside')
     aside.innerHTML='<p>'+detail+'</p><button>Guide · '+guide+ico('arrow')+'</button>'
     aside.querySelector('button').onclick=()=>jumpGuide(guide)
     page.append(aside)
   }else{
     const foot=document.createElement('div')
     foot.className='docFoot'
     foot.innerHTML='<button data-go>Next guide '+ico('arrow')+'</button>'
     foot.firstChild.onclick=()=>select((i+1)%articles.length)
     if(i<3){
       const get=document.createElement('button')
       get.innerHTML=ico('down')+'Download for '+(i===0?'Windows':label)
       get.onclick=()=>$('#downloads').showModal()
       foot.prepend(get)
     }
     page.append(foot)
   }
   if(!motion.matches)page.animate([{opacity:.3,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:280})
 }
 articles.forEach(([label],i)=>{
    const b=document.createElement('button')
    b.innerHTML=label+ico('arrow')
    b.onclick=()=>select(i)
    buttons.append(b)
    index.push([label,articles[i].join(' '),root,()=>select(i)])
 })
 select(0)
}
reader('#catalog',[
 ['Tabs and windows','Windows and profiles serve different purposes','To compare two pages side by side, open another window in the same profile. Both windows use the same session.','For two independent sign-ins to one service, create a second profile. Give it a distinct color and its own download folder.'],
 ['Sleep and memory','Keep a project until tomorrow','The tab timer unloads individual pages. The profile timer acts on all tabs belonging to a profile when you stop using it.','You can also limit simultaneously active profiles. If the limit is exceeded, Silas chooses the least recently used profile first. Active profiles in open windows stay available.'],
 ['Isolation','Two accounts on one site','Open personal email in one profile and work email in another. Cookies, cache, local data and service workers are stored in separate partitions. Each profile has its own bookmarks and history.','Give profiles names and colors. Pin a domain to the Work profile. If you open it in your Personal profile, the browser offers to switch.','Cloning a profile copies its settings. You can sign in to another account in the new profile.'],
 ['Network and VPN','A dedicated connection for each project','The proxy library stores and checks HTTP and SOCKS5 connections, including authenticated ones. One profile can use a proxy while another uses a regular connection.','Silas Pro lets you import a WireGuard configuration from your provider. The tunnel serves a specific profile. Other apps continue using their own connections.','No hosted VPN servers are included.'],
 ['Privacy','What information a site can see','In the profile, open the built-in privacy check to view the public IP, language, time zone, platform and WebRTC status. WebRTC restrictions may affect calls.','Privacy settings restrict some data available to sites. Diagnostics do not prove anonymity, and device and network characteristics can still be recognizable. Signing in to the same account links sessions for that service.','Saved passwords use protected OS storage, and new cookie data is encrypted in release builds. History and bookmarks stay in the profile. The entire profile directory is not encrypted.'],
 ['Fingerprint','A separate set of device values per profile','Each profile has one of two fingerprint modes. In Privacy mode the fingerprint is shared, “like everyone else’s”, and cannot be configured. In Antidetect mode every profile gets its own set: platform, User-Agent and Client Hints, screen, languages, time zone, CPU cores, memory and GPU.','The values are built from the profile seed, so they stay the same between launches and the profile does not “change device”. Pick a device from the built-in database or set any field by hand. A consistency summary lists mismatches a site could notice.','Time zone, language and geolocation can follow the proxy’s country. Pro adds country templates that set language, time zone and screen in one choice. Fonts and exact rendering still come from your system, so Silas cannot promise that a site will not recognize a device or an account.'],
 ['Warm-up','A profile with history and cookies before its first working day (Pro)','Warm-up opens ordinary sites in background tabs, waits, scrolls and closes them. A new profile gets history and cookies instead of empty storage. Run a single pass or set a multi-day plan with a number of sessions per day and their length.','Warm-up only browses: no clicks, likes, comments, follows or sign-ins. The profile uses the same proxy, blocker and fingerprint settings as in manual work. A plan runs while Silas is open.'],
 ['Blocking','Rules for individual sites','The built-in blocker filters requests and hides page elements. Filter sources include EasyList, EasyPrivacy, uBlock Origin lists and RU AdList.','If a player or form fails to load, open the protection menu for that page. Add an exception for the domain and test the page again.'],
 ['Backups','Settings separate from sessions','A settings backup contains your profiles, themes, avatars, layout and proxy library without passwords. It can be scheduled.','A full backup additionally stores cookies and site storage. It is created manually and password-protected. It may contain active sessions, so keep it in a safe place.'],
 ['AI and translation','Working with the page','The free AI agent uses your own API key. It can find a passage on an open page or compare entries. Your provider receives request data and may charge for usage.','With Pro, open Claude or ChatGPT beside a site and sign in to your own service account.','Page translation supports LibreTranslate or DeepL. Text is sent to the chosen service.'],
 ['Extensions','What can you add?','Silas loads unpacked Chrome Manifest V3 extensions. Each profile has its own extension storage. Feature availability depends on the Chrome APIs supported by Electron.','Themes are loaded separately. Choose colors, font, background and corner radius in Appearance.']
])
reader('#manual',[
 ['Windows','Windows 10 and 11 · x64','Click Download Silas, choose Windows and save <code>Silas-1.0.3-win-x64-setup.exe</code>. Run the installer in your own Windows account.','The 1.0.3 installer does not yet have a publisher signature. Download only from the official release and verify the file checksum.','After launch, save your Silas number and create your first profile. You can set Silas as the default browser in Windows Settings.'],
 ['macOS','Apple silicon and Intel','Open About This Mac from the Apple menu. Choose Apple silicon for Apple M-series chips, or Intel for an Intel processor.','Open the DMG and read Install.txt. The app is ad-hoc signed, without an Apple Developer ID signature or notarization. Apple system passkeys are not currently supported; choose another sign-in method if the site offers one.'],
 ['Linux','AppImage and Debian · x64','Make the AppImage executable in its file properties, then double-click to run it. Version 1.0.3 uses a modern AppImage runtime. A working system FUSE setup is required for normal launch.','On Debian and Ubuntu, install the DEB package using the graphical package manager. A protected system keyring is required for encrypted secrets. The .zsync file is update metadata for compatible AppImage update tools.'],
 ['First profile','Save your Silas number','On first launch, the browser shows a 16-digit number that grants access to your account. Save it in a password manager. There is no email recovery. Never include your number in screenshots.','Choose New profile and set a name and color. Create a second profile and open the same site. The new session starts with empty site storage.'],
 ['Appearance','Import a theme','Save a Silas theme as a JSON file. Open Settings → Appearance → Import theme and choose the file.','The theme appears alongside the built-in themes. Edit or export it, and customize the start page and toolbar buttons separately.'],
 ['Extensions','Add an unpacked extension','Unpack an extension archive from a trusted source. Find the folder containing <code>manifest.json</code>. Silas supports Manifest V3 extensions.','In Silas Settings, open Extensions and choose the option to add an unpacked folder. Select that folder and check that the extension appears in the list.','Keep the folder where it is. Silas loads the extension from it again on the next launch. If you see a missing manifest.json error, check for an extra nested folder.'],
 ['Site rules','Open a link in the right profile','Open Silas Settings, go to Sites and profiles, and find the option to pin a site.','Enter a domain without a path, such as <code>example.com</code>. Choose a profile and pin the domain. The rule also applies to subdomains.','Test the rule from another profile. Silas offers to open the link in the correct session. To undo the rule, remove the domain from the pinned sites list.'],
 ['Tab sleep','Choose an idle interval','In Settings, open Tab sleep and choose an idle interval or Never. The initial timer is 30 minutes.','Profile sleep has its own setting for unloading idle profiles. Check both timers if you want to keep all pages open for a long time.','Idle background tabs may be unloaded even when their profile remains open. Save forms or drafts before a long break.'],
 ['Connection check','Check the selected profile','Open the intended profile and check the name and color in the toolbar. If using a proxy, check its entry in the library. Restart the profile after changing its proxy.','Open the built-in privacy check. Compare the public IP, country, language, time zone and WebRTC status with your intended settings.','If the result differs, check which profile is open and which connection it uses. A check in one window says nothing about other profiles.'],
 ['Profile fingerprint','Antidetect mode and country templates','Open the profile and go to the Fingerprint tab. In Fingerprint mode choose Antidetect. Privacy uses one shared fingerprint, and your own values can be set only in Antidetect.','Choose the device, languages, screen, cores, memory, GPU and time zone, or leave “random”: the values come from the profile seed. A consistency summary appears below; fix mismatches before saving.','To match the profile to its proxy, open Network and proxy, turn on the options under Matching the proxy and check the proxy. With Pro, the Fingerprint tab has Apply a template with a country. Generate a new fingerprint changes the seed, and Save locks the result.'],
 ['Profile warm-up','How to run warm-up (Pro)','Warm-up is part of Pro. Open the profile in a window, then find Profile warm-up in its settings. You can leave the site list empty to use the ready list.','For a single run press Warm up profile. For a multi-day plan set Days, Sessions a day and Minutes each: Silas opens a window for every session while the browser is running. Stop interrupts the run.','Warm-up does not sign in or click anything. If the account needs to be signed in, do it beforehand.'],
 ['Backup','Back up before moving','In Backups, choose a folder on another drive. Create a settings backup now or schedule a daily one. Choose how many recent backups to keep.','For a backup with site data, choose a full backup including site data. Enter the password twice and start the full backup. Keep the password separate from the file.','Wait for the completion message. If any files were skipped, close apps using those files and repeat the backup.'],
 ['Page translation','Connect a translation service','For LibreTranslate, enter the address of the server you choose. DeepL requires an API key. Select the target language.','Open a public page with text and press the translate button. A short article with selectable text is a useful test.','If translation fails, check server availability, the API key and service limits. Text inside an image is not sent as ordinary page text.'],
 ['If a site does not work','Narrow down the cause','Write down where the problem occurs. Compare with another browser on the same connection. If it happens in both, the network or site may be the cause.','Test the page in a new profile without extensions. If that helps, return to your profile and check extensions one at a time.','If a filter breaks a page, add a temporary exception for that specific domain. When reporting a bug, include the OS, Silas version and reproduction steps.'],
 ['Move data','Move to another computer','Create a full backup and store its password separately. If you only need settings, a settings backup is enough.','Install Silas on the new device. In Backups, choose Restore from file. Check the date, backup type and number of profiles.','If everything looks correct, choose Restore and restart. Confirm access to sites before deleting your original copy. OS-protected secrets may need to be entered again.'],
 ['Updating','Before updating','Make a backup and close the browser. Download the new package for your platform and install it under the same OS account.','Install over the existing installation under the same OS account, and preserve the SilasData folder of any older portable build. After updating, check the app version and your profile data.']
])
for(const [target,label] of [['.keys','Keyboard shortcuts'],['.boundary','Profile data'],['.labnote','Memory measurements']]){
 const el=$(target)
 index.push([label,label+' '+el.textContent,el,()=>{}])
}
const answers=[
 ['Can I open the same site in different profiles?','Yes. Pick another session in the profile menu and open the same address. If the domain is pinned to a specific profile, Silas offers to switch. You stay in control.'],
 ['What does cloning a profile copy?','Settings are copied. The duplicate has empty site storage, so you sign in separately. To move active sessions to your own computer, use a full backup.'],
 ['Can I recover my Silas number by email?','No. Save the number in your password manager on first launch. It grants account access, so keep it out of screenshots and public reports.'],
 ['How do chat panels and the AI agent differ?','The chat panel opens the service website alongside a page. The agent receives a task and can interact with the tab. It requires your model provider API key.'],
 ['Why does a Chrome extension not work?','First check that the selected unpacked folder contains manifest.json. Electron supports only part of the Chrome extension API. An extension that needs an unavailable API may load without working fully.'],

 ['How many profiles are free?','There is no limit on saved profiles. Open tabs use memory and CPU, so the number of active profiles depends on your computer and the sites.'],
 ['How do Privacy and Antidetect modes differ?','In Privacy mode the fingerprint is shared and its values cannot be changed. In Antidetect mode every profile has its own set of device values, built from the profile seed, which stays the same between launches. Any value can be set by hand. Silas does not guarantee that a site will not recognize a device or an account.'],
 ['What does profile warm-up do?','In Pro, a profile visits several ordinary sites in background tabs, scrolls pages and pauses, building history and cookies. It does not click, like, comment, follow or sign in to accounts.'],
 ['What happens to a sleeping tab?','Silas unloads the page but keeps the tab address. When you return, the page reloads. Unfinished form text may be lost.'],
 ['Can I use Silas without a proxy?','Yes. Websites in that profile see the address of your regular connection. You can add a proxy later.'],
 ['Where is my data stored?','On your computer. Default paths are %APPDATA%\\silas on Windows, ~/Library/Application Support/silas on macOS and ~/.config/silas on Linux. Older Windows portable builds stored data in a SilasData directory next to the executable. No separate portable package is published for 1.0.3.'],
 ['Is there sync between computers?','Use backups to move profiles between devices. Pro window sync repeats actions across selected open windows on the same device.'],
 ['What happens when Pro expires?','Your profiles and settings remain. Paid tools become unavailable. Before continuing, check the connection settings of profiles that used WireGuard.'],
 ['How much does translation or AI cost?','Request costs depend on the service you choose. Agent API access and third-party chat subscriptions are billed by their respective providers.'],
 ['How can I contact the developers?','The Support section below links to bug reports, feature suggestions and private vulnerability reports.']
]
$('#questions').innerHTML=answers.map(([q,a])=>'<details><summary>'+q+'</summary><p>'+a+'</p></details>').join('')
answers.forEach(([q,a],i)=>{
 const item=$('#questions').children[i]
 index.push([q,q+' '+a,item,()=>item.open=true])
})
for(const [id,title] of [['activity','Tab and profile sleep'],['themes','Theme gallery'],['pro','Silas Pro pricing'],['about','About'],['updates','What is new'],['support','Help and support'],['website-data','Website data'],['license','License and Pro']]){
 const section=document.getElementById(id)
 index.push([title,title+' '+section.textContent,section,()=>{}])
}
function searchSite(){
 const term=$('#find').value.trim().toLowerCase()
 const found=index.filter(([,text])=>text.toLowerCase().includes(term)).sort((a,b)=>Number(b[0].toLowerCase().includes(term))-Number(a[0].toLowerCase().includes(term)))
 const results=$('#results')
 results.replaceChildren()
 if(!found.length)results.innerHTML='<p>Nothing found. Try “themes” or “VPN”.</p>'
 for(const [title,,target,activate] of found){
    const b=document.createElement('button')
    b.className='row'
    b.innerHTML=esc(title)+ico('arrow')
    b.onclick=()=>{closePanel();expandDemo(false);activate();target.scrollIntoView({block:'start'})}
    results.append(b)
 }
}
