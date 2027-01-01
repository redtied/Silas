'use strict'
const $=q=>document.querySelector(q), all=q=>[...document.querySelectorAll(q)]
const motion=matchMedia('(prefers-reduced-motion: reduce)')
const base='https://github.com/redtied/Silas/releases/download/v1.0.3/'
const files=[
 ['Windows','x64 · установщик','Silas-1.0.3-win-x64-setup.exe'],
 ['macOS','Apple silicon','Silas-1.0.3-mac-arm64.dmg'],
 ['macOS','Intel','Silas-1.0.3-mac-x64.dmg'],
 ['Linux','AppImage x64','Silas-1.0.3-x86_64.AppImage'],
 ['Linux','.zsync · обновления','Silas-1.0.3-x86_64.AppImage.zsync'],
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
 {name:'Личный',color:'#bba2ff',theme:0,desc:'Личная почта и закладки. Переключите профиль, чтобы открыть другую сессию.'},
 {name:'Работа',color:'#a7d0f7',theme:1,desc:'Рабочие аккаунты остаются здесь. У профиля свои cookies и история.'},
 {name:'Студия',color:'#ffa977',theme:2,desc:'Отдельный профиль для проекта со своим прокси, темой и расширениями.'}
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
const labels=['Бриг','Галактика','Сталь','Терминал','Тайная вечеря','Афинская школа']
const themeFiles=['brig','galaxy','steel','terminal','last-supper','school-of-athens']
const panel=$('#panel'),who=$('#who')
const avatar=(i)=>'<i class="avatar" style="--color:'+profiles[i].color+'"></i>'
const row=(icon,title,sub,action)=>'<button class="row" data-panel="'+action+'">'+ico(icon)+'<span>'+title+(sub?'<small>'+sub+'</small>':'')+'</span>'+ico('chev')+'</button>'
const profileList=()=>profiles.map((p,i)=>'<button class="row choose" aria-pressed="'+(i===current)+'" data-switch="'+i+'">'+avatar(i)+'<span>'+esc(p.name)+'<small>'+(i===current?'Сейчас в этом окне':p.temp?'Разовый профиль':'Спит')+'</small></span>'+(i===current?ico('check'):'')+'</button>').join('')
function closePanel(){panel.hidden=true;who.setAttribute('aria-expanded',false)}
function showProfile(i,animate=true){
 current=(i+profiles.length)%profiles.length
 const p=profiles[current]
 $('.stage').style.setProperty('--color',p.color)
 $('.who b').textContent=p.name
 $('#count').textContent=String(current+1).padStart(2,'0')+' / '+String(profiles.length).padStart(2,'0')
 $('#desc').textContent=p.desc
 $('.page').dataset.theme=p.theme
 $('.quick').innerHTML=profiles.slice(0,4).map((obj,k)=>'<button data-switch="'+k+'" aria-pressed="'+(current===k)+'">'+avatar(k)+'<span>'+esc(obj.name)+'</span></button>').join('')+'<button data-panel="create">'+ico('plus')+'Создать</button>'
 renderMotif()
 if(animate&&!motion.matches)$('.page').animate([{opacity:.28,transform:'scale(1.035)'},{opacity:1,transform:'none'}],{duration:480,easing:'cubic-bezier(.22,1,.36,1)'})
}
// Сайт: только форма создания профиля. Остальные меню сохраняют прежнюю разметку и обработчики.
const createColors=['#b59be6','#92dfc5','#78b8ee','#ffb478','#e9a1aa','#a8acba']
function renderCreateProfile(){
 const swatches=createColors.map(color=>'<button type="button" class="profileCreateSwatch" data-create-color="'+color+'" style="--pick:'+color+'" aria-label="Цвет '+color+'" aria-pressed="false"><span>'+ico('check')+'</span></button>').join('')
 const themes=labels.slice(0,3).map((name,i)=>'<button type="button" class="profileCreateTheme" data-create-theme="'+i+'" aria-pressed="false"><img src="assets/themes/'+themeFiles[i]+'.jpg" alt=""><span>'+name+ico('check')+'</span></button>').join('')
 return '<form id="profileForm" class="profileCreateForm"><div class="profileCreateIdentity"><i id="profileCreateAvatar" class="avatar" aria-hidden="true" style="--color:#92dfc5">П</i><label for="profileCreateName">Название профиля<input id="profileCreateName" name="nickname" autocomplete="off" maxlength="24" required pattern=".*\\S.*" value="Профиль '+(profiles.length+1)+'"></label></div><div class="profileCreateGroup"><div class="profileCreateLabel">Цвет метки<span id="profileCreateHex">#92DFC5</span></div><div class="profileCreateColors" role="group" aria-label="Цвет метки">'+swatches+'<label title="Свой цвет" class="profileCreateCustom">'+ico('plus')+'<input type="color" name="labelColor" value="#92dfc5" aria-label="Свой цвет"></label></div></div><div class="profileCreateGroup"><div class="profileCreateLabel">Тема</div><div class="profileCreateThemes" role="group" aria-label="Тема профиля">'+themes+'</div><input type="hidden" name="theme" value="0"></div><button type="submit" class="save profileCreateSave">'+ico('plus')+'Создать профиль</button></form><p class="profileCreateNote">Только в демо. После обновления всё сбросится.</p>'
}
function setupCreateProfile(){
 const form=panel.querySelector('.profileCreateForm')
 const name=form.elements.nickname,color=form.elements.labelColor,theme=form.elements.theme
 function sync(){
  const picked=color.value.toLowerCase(),preview=form.querySelector('#profileCreateAvatar')
  preview.style.setProperty('--color',picked)
  preview.textContent=(Array.from(name.value.trim())[0]||'П').toUpperCase()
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
 const names={list:'Профили',manage:'Все профили',create:'Новый профиль',prefs:'Настройки профиля',appearance:'Оформление',privacy:'Защита профиля',settings:'Настройки Silas',help:'Демо браузера',ai:'Панели ИИ'}
 panel.hidden=false;who.setAttribute('aria-expanded',true)
 const top='<div class="panelTop">'+(mode!=='list'?'<button data-panel="list" aria-label="Назад">'+ico('arrow')+'</button><b>'+names[mode]+'</b>':'')+'<button data-dismiss aria-label="Скрыть меню">×</button></div>'
 let body=''
 if(mode==='list'){
 body='<div class="identity">'+avatar(current)+'<span><b>'+esc(p.name)+'</b><small>'+(p.temp?'Разовый профиль':'Приватность　без прокси')+'</small></span></div>'+
 row('tune','Настройки профиля','Оформление, имя и цвет','prefs')+'<hr><div class="tiny mono">ПРОФИЛИ · '+profiles.length+'</div>'+profileList()+
 row('plus','Новый профиль','','create')+'<button class="row" data-temp><span class="one">1</span>Разовый профиль</button><hr>'+
 row('grid','Все профили','','manage')+row('out','Claude и ChatGPT','','ai')+row('tune','Настройки Silas','','settings')
 }else if(mode==='manage'){
 body=profileList()+row('plus','Новый профиль','','create')+'<button class="row" data-reset>Сбросить демо</button>'
 }else if(mode==='create'){
 body=renderCreateProfile()
 }else if(mode==='prefs'){
 const fresh=mode==='create'
 body='<form id="profileForm"><label>Название<input name="nickname" autocomplete="off" maxlength="24" required pattern=".*\\S.*" value="'+(fresh?'Профиль '+(profiles.length+1):esc(p.name))+'"></label><label>Цвет метки<input type="color" name="labelColor" value="'+(fresh?'#92dfc5':p.color)+'"></label><label>Тема<select name="theme">'+labels.slice(0,3).map((name,i)=>'<option value="'+i+'" '+(i===(fresh?0:p.theme)?'selected':'')+'>'+name+'</option>').join('')+'</select></label><button class="save">'+(fresh?'Создать':'Сохранить')+'</button></form><p>Изменения действуют только в этом демо до обновления страницы.</p>'
 }else if(mode==='appearance'){
 body=labels.slice(0,3).map((name,k)=>'<button class="row" data-skin="'+k+'">'+name+(k===p.theme?ico('check'):'')+'</button>').join('')+'<p>У каждого профиля своя тема. Смените её, затем переключитесь на соседний профиль.</p>'
 }else if(mode==='settings'){
 body=row('tune','Оформление',labels[p.theme],'appearance')+row('grid','Все профили','','manage')+row('shield','Приватность','','privacy')+'<button class="row" data-reset>Сбросить демо</button>'
 }else if(mode==='privacy'){
 body='<p>В Silas у каждого профиля свои cookies, кеш и хранилище сайтов. Для одного профиля можно выбрать прокси, для другого оставить обычное подключение.</p><p>Это демонстрация интерфейса. Она не меняет сетевые настройки устройства.</p><a href="#features">О приватности и сети ↓</a>'
 }else if(mode==='ai'){
 body='<p>В Silas Pro чаты можно открыть рядом со страницей. Вход выполняется на сайте выбранного сервиса. В демо авторизация отключена.</p><a href="#pro">Сравнить версии ↓</a>'
 }else{
 body='<input id="find" type="search" aria-label="Искать по сайту" placeholder="Например, прокси" autocomplete="off"><div id="results"></div>'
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
 profiles.push({name,color,theme,temp,desc:temp?'Разовый профиль удалится при переключении.':'Новый профиль создан только в демонстрации.'})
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
 else if('temp'in d)createProfile('Разовый','#dddded',2,true)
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
 const title=on?'Свернуть демонстрацию':'Развернуть демонстрацию'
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
 $('#term').textContent='За '+button.textContent
})
const index=[]
const exercises={
 'Изоляция':['Рабочий домен','Правило профиля','Отдельная сессия','Закрепите домен рабочей почты за профилем «Работа». Если откроете ссылку из личного профиля, Silas спросит, хотите ли вы переключиться.','Правила для сайтов'],
 'Сеть и VPN':['Профиль','Прокси или VPN','Сайт','Проверьте выбранное подключение в самом профиле. Успешная проверка прокси в библиотеке показывает доступность сервера. Для проверки конкретного маршрута нужен открытый профиль.','Проверка подключения'],
 'Приватность':['Страница','Параметры профиля','Устройство','Перед передачей скриншота диагностики скройте IP, номер Silas и адреса личных страниц. Результат проверки относится к тому профилю, в котором вы её запустили.','Проверка подключения'],
 'Отпечаток':['Зерно профиля','Параметры устройства','Что видит сайт','Проверяйте результат в самом профиле: вкладка «Отпечаток» показывает значения и сводку согласованности до сохранения. Новое зерно даёт новый набор, а после сохранения вкладки профиля перезапускаются.','Отпечаток профиля'],
 'Прогрев':['Список сайтов','Фоновые вкладки','История и cookies','Если нужен вход в аккаунт, выполните его заранее: прогрев никуда не входит. Для лент вроде TikTok или Instagram есть отдельный набор с более долгими сессиями.','Прогрев профиля'],
 'Блокировка':['Запрос страницы','Фильтры','Решение по домену','Проверьте проблемное действие ещё раз после обновления страницы. Если исключение не помогло, удалите его. Проверьте расширения и сетевое подключение.','Если сайт не работает'],
 'Резервные копии':['Профили','Файл .silasbackup','Восстановление','Для регулярного сохранения оформления выберите копию настроек. При переезде на другой компьютер полная копия дополнительно сохранит данные сайтов.','Резервная копия'],
 'ИИ и перевод':['Вкладка','Выбранный сервис','Результат','Подписка на чат и доступ к API модели оплачиваются отдельно. Перед переводом приватной страницы учитывайте, какой сервис получит её текст.','Перевод страниц'],
 'Расширения':['Папка расширения','Профили','Свои настройки','Например, в двух профилях можно войти в одно расширение под разными аккаунтами. Для каждого входа сохраняются свои данные.','Расширения'],
 'Вкладки и окна':['Два окна','Один профиль','Общая сессия','Если выйти из аккаунта в одном окне, второе окно того же профиля тоже может запросить вход. Чтобы открыть ссылку отдельно, выберите «Открыть в другом профиле» в контекстном меню.','Первый профиль'],
 'Сон и память':['Фоновая вкладка','Таймер','Выгрузка страницы','У сна вкладок и профилей разные таймеры. Если читаете справку в одной вкладке, другие страницы этого профиля могут заснуть.','Сон вкладок']
}
const exampleRows=[
 ['Вход на сайт','Отдельно','У каждого профиля свои cookies, IndexedDB, локальное хранилище, кеш и сервис-воркеры.'],
 ['Закладки и история','Отдельно','Ссылки из рабочего профиля остаются в его истории. Запись истории можно отключить.'],
 ['Прокси и VPN','По выбору','Два профиля могут выходить через один сервер или через разные подключения.'],
 ['Загрузки','По выбору','Укажите в профилях разные папки. Если выбрать общий каталог, файлы окажутся рядом на диске.'],
 ['Параметры устройства','Частично','В режиме «Антидетект» у профиля свой набор: платформа, экран, язык, часовой пояс, ядра, память и видеокарта. Шрифты, точная отрисовка и сетевой стек остаются от вашей системы.'],
 ['Операционная система','Общая','Все профили запускаются на одном устройстве. Защита файлов на диске зависит от прав учётной записи ОС.']
]
$('.dataRows').innerHTML=exampleRows.map(([name,group,text])=>'<div><b>'+name+'</b><span>'+group+'</span><p>'+text+'</p></div>').join('')
const keyData=[['Новая вкладка','T'],['Закрыть вкладку','W'],['Вернуть закрытую вкладку','Shift + T'],['Адресная строка','L'],['Найти на странице','F'],['Обновить без кеша','Shift + R'],['Добавить закладку','D'],['Загрузки','J'],['Сбросить масштаб','0'],['Панель ИИ · Pro','Shift + A']]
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
$('[data-read=sleep]').onclick=()=>jumpGuide('Сон вкладок')
all('[data-try]').forEach(el=>el.onclick=()=>{
 const action=el.dataset.try
 if(action==='switch'){switchProfile(current===1?0:1);openPanel()}
 if(action==='create'){openPanel('create')}
 if(action==='guest'){closePanel();createProfile('Разовый','#dddded',2,true)}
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
     aside.innerHTML='<p>'+detail+'</p><button>Инструкция · '+guide+ico('arrow')+'</button>'
     aside.querySelector('button').onclick=()=>jumpGuide(guide)
     page.append(aside)
   }else{
     const foot=document.createElement('div')
     foot.className='docFoot'
     foot.innerHTML='<button data-go>Следующая инструкция '+ico('arrow')+'</button>'
     foot.firstChild.onclick=()=>select((i+1)%articles.length)
     if(i<3){
       const get=document.createElement('button')
       get.innerHTML=ico('down')+' Скачать для '+(i===0?'Windows':label)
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
 ['Вкладки и окна','Окно и профиль решают разные задачи','Если нужно сравнить две страницы рядом, откройте второе окно того же профиля. Оба окна будут использовать общую сессию.','Для двух независимых входов в один сервис создайте второй профиль. Его можно выделить цветом и дать ему свою папку загрузок.'],
 ['Сон и память','Как сохранить проект до завтра','Таймер вкладок выгружает отдельные страницы. Таймер профиля работает со всеми его вкладками, когда вы перестаёте пользоваться этим профилем.','Ещё можно задать предел одновременно активных профилей. Если его превысить, Silas сначала выберет профиль, которым дольше всего не пользовались. Активные профили открытых окон останутся доступны.'],
 ['Изоляция','Два аккаунта одного сайта','Откройте личную почту в одном профиле, а рабочую в другом. Cookies, кеш, локальные данные и сервис-воркеры хранятся в отдельных разделах. У каждого профиля свои закладки и история.','Присвойте профилям имена и цвета. Закрепите домен за рабочим профилем. Если вы откроете его в личном, браузер предложит переключиться.','При клонировании профиля копируются настройки. В новом профиле можно войти в другой аккаунт.'],
 ['Сеть и VPN','Своё подключение для каждого проекта','В библиотеке прокси можно хранить и проверять подключения HTTP и SOCKS5, в том числе с авторизацией. У каждого профиля можно выбрать собственный прокси или прямое соединение.','В Silas Pro можно импортировать конфигурацию WireGuard от своего провайдера. Туннель обслуживает конкретный профиль. Другие приложения продолжают работать через свои подключения.','Собственных VPN-серверов в подписке нет.'],
 ['Приватность','Какие данные видны сайту','Внутри профиля откройте «Что ты отдаёшь наружу». Там можно посмотреть внешний IP, язык, часовой пояс, платформу и состояние WebRTC. Ограничения WebRTC могут влиять на звонки.','Настройки приватности ограничивают часть доступных сайтам данных. Диагностика не подтверждает анонимность, а характеристики устройства и сети могут быть узнаваемыми. Вход в один и тот же аккаунт связывает сессии для самого сервиса.','Сохранённые пароли защищает системное хранилище, а новые данные cookies в релизной сборке шифруются. История и закладки остаются в профиле. Папка профиля целиком не зашифрована.'],
 ['Отпечаток','Свой набор параметров у каждого профиля','У профиля два режима отпечатка. В режиме «Приватность» отпечаток общий, «как у всех», и не настраивается. В режиме «Антидетект» каждый профиль получает свой набор: платформа, User-Agent и Client Hints, экран, языки, часовой пояс, ядра процессора, память и видеокарта.','Значения собираются из зерна профиля, поэтому не меняются между запусками: профиль не должен «менять устройство». Устройство можно выбрать из базы готовых наборов или задать любое поле вручную. Сводка согласованности показывает расхождения, которые может заметить сайт.','Часовой пояс, язык и геолокацию можно согласовать со страной прокси. В Pro есть шаблоны стран: язык, часовой пояс и экран выбираются одним действием. Шрифты и точная отрисовка остаются от вашей системы, поэтому Silas не обещает, что сайт не узнает устройство или аккаунт.'],
 ['Прогрев','Профиль с историей и cookies до первого рабочего дня (Pro)','Прогрев открывает в фоновых вкладках обычные сайты, ждёт, прокручивает страницы и закрывает их. Так у нового профиля появляются история и cookies вместо пустого хранилища. Можно запустить один проход или составить план на несколько дней: число сессий в день и их длительность.','Прогрев только просматривает страницы: без нажатий, лайков, комментариев, подписок и входа в аккаунты. Профиль работает с тем же прокси, блокировщиком и параметрами отпечатка, что и при ручной работе. План выполняется, пока запущен Silas.'],
 ['Блокировка','Правила для отдельных сайтов','Встроенный блокировщик фильтрует запросы и скрывает элементы страниц. В числе источников фильтров EasyList, EasyPrivacy, списки uBlock Origin и RU AdList.','Если на сайте не загружается плеер или форма, откройте меню защиты этой страницы. Добавьте исключение для домена и проверьте страницу ещё раз.'],
 ['Резервные копии','Настройки отдельно от сессий','Копия настроек содержит список профилей, темы, аватарки, расположение элементов и библиотеку прокси без паролей. Её создание можно запланировать.','Полная копия дополнительно сохраняет cookies и хранилища сайтов. Она создаётся вручную и защищается паролем. Внутри могут быть активные сессии, поэтому храните такой файл в защищённом месте.'],
 ['ИИ и перевод','Работа со страницей','В бесплатной версии ИИ-агент работает с вашим API-ключом. Он может найти фрагмент на открытой странице или сравнить записи. Провайдер получает данные для запроса и может брать плату.','В Pro можно открыть Claude или ChatGPT рядом с сайтом и войти в собственный аккаунт сервиса.','Для перевода страниц можно выбрать LibreTranslate или DeepL. Текст отправляется выбранному сервису.'],
 ['Расширения','Что можно добавить','Silas загружает распакованные расширения Chrome Manifest V3. У каждого профиля своё хранилище расширений. Доступность функций зависит от поддержки API Chrome в Electron.','Темы загружаются отдельно. Выберите цвета, шрифт, фон и радиус скругления в разделе «Внешний вид».']
])
reader('#manual',[
 ['Windows','Windows 10 и 11 · x64','Нажмите «Скачать Silas», выберите Windows и сохраните <code>Silas-1.0.3-win-x64-setup.exe</code>. Запустите установщик в своей учётной записи.','Установщик 1.0.3 пока без цифровой подписи издателя. Скачивайте только из официального релиза и проверяйте контрольную сумму файла.','После запуска сохраните номер Silas и создайте первый профиль. В настройках Windows можно назначить Silas браузером по умолчанию.'],
 ['macOS','Apple silicon и Intel','В меню Apple откройте «Об этом Mac». Выберите Apple silicon для чипов Apple M. Для процессоров Intel есть отдельная сборка.','Откройте образ DMG и ознакомьтесь с Install.txt. У сборки подпись ad-hoc, без Apple Developer ID и нотариализации. Системные ключи доступа Apple пока не поддерживаются; используйте другой способ входа, если сайт его предлагает.'],
 ['Linux','AppImage и Debian · x64','Для AppImage разрешите запуск файла как программы в его свойствах. Запустите приложение двойным щелчком. В 1.0.3 используется современный runtime AppImage. Для обычного запуска требуется рабочая поддержка FUSE в системе.','В Debian и Ubuntu можно установить пакет DEB через графический менеджер пакетов. Для зашифрованных секретов нужен защищённый системный keyring; файл .zsync служит для совместимых средств обновления AppImage.'],
 ['Первый профиль','Сохраните номер Silas','При первом запуске браузер показывает 16-значный номер. Он даёт доступ к аккаунту. Сохраните его в менеджере паролей. Восстановления по почте нет. Не показывайте номер на скриншотах.','Выберите «Новый профиль», задайте имя и цвет. Создайте второй профиль и откройте тот же сайт. Новая сессия начнётся с пустым хранилищем.'],
 ['Оформление','Импорт темы','Сохраните тему Silas в формате JSON. Откройте «Настройки → Внешний вид → Импорт темы» и выберите файл.','Тема появится рядом со встроенными. Её можно отредактировать и экспортировать. Стартовую страницу и кнопки панели можно настроить отдельно.'],
 ['Расширения','Как добавить расширение из папки','Распакуйте архив расширения из доверенного источника. Найдите папку, в которой лежит <code>manifest.json</code>. Silas поддерживает расширения Manifest V3.','В настройках Silas откройте «Расширения», нажмите «Добавить распакованную папку» и выберите эту папку. Проверьте, что название расширения появилось в списке.','Оставьте папку на месте. При следующем запуске Silas снова загрузит расширение из неё. Если после распаковки вы видите ошибку «нет manifest.json», проверьте, есть ли внутри ещё одна папка.'],
 ['Правила для сайтов','Как открыть ссылку в нужном профиле','Откройте настройки Silas и перейдите в «Сайты и профили». Найдите «Закрепить сайт».','Укажите домен без пути, например <code>example.com</code>. Выберите профиль и нажмите «Закрепить». Правило распространяется на поддомены.','Проверьте правило из другого профиля. Silas предложит открыть ссылку в нужной сессии. Чтобы отменить правило, выберите «Убрать» в списке закреплённых сайтов.'],
 ['Сон вкладок','Выберите время бездействия','В настройках найдите «Сон вкладок» → «Усыплять вкладку без внимания». Выберите интервал или «Никогда». Изначально таймер равен 30 минутам.','В «Сон профилей» отдельно настраивается выгрузка неактивных профилей. Если вы хотите оставить все страницы открытыми надолго, проверьте оба таймера.','Старые фоновые вкладки могут выгружаться, даже если этот профиль открыт. Перед длительным перерывом сохраните форму или черновик.'],
 ['Проверка подключения','Как проверить выбранный профиль','Откройте нужный профиль, сверив имя и цвет на панели. Если используете прокси, проверьте запись в библиотеке. После смены прокси перезапустите профиль.','Откройте «Что ты отдаёшь наружу». Сверьте внешний IP, страну, язык, часовой пояс и состояние WebRTC с ожидаемыми настройками.','Если результат отличается, перепроверьте, какой профиль открыт и какое подключение назначено. Проверка одного окна не описывает соседние профили.'],
 ['Отпечаток профиля','Режим «Антидетект» и шаблон страны','Откройте профиль и перейдите на вкладку «Отпечаток». В строке «Режим отпечатка» выберите «Антидетект». «Приватность» использует общий отпечаток, а свои значения можно задавать только в «Антидетекте».','Выберите устройство, языки, экран, ядра, память, видеокарту и часовой пояс или оставьте «случайное»: значения возьмутся из зерна профиля. Ниже видна сводка согласованности, расхождения лучше исправить до сохранения.','Чтобы согласовать профиль с прокси, откройте «Сеть и прокси», включите пункты в блоке «Согласование с прокси» и проверьте прокси. В Pro на вкладке «Отпечаток» есть «Применить шаблон» со страной. «Сгенерировать новый отпечаток» меняет зерно, а «Сохранить» фиксирует результат.'],
 ['Прогрев профиля','Как запустить прогрев (Pro)','Прогрев входит в Pro. Откройте профиль в окне и найдите в его настройках блок «Прогрев профиля». Список сайтов можно оставить пустым: тогда используется готовый.','Для одного прохода нажмите «Прогреть профиль». Для плана на несколько дней задайте «Дней», «Сессий в день» и «Минут в сессии»: Silas сам откроет окно на каждую сессию, пока браузер запущен. Кнопка «Остановить» прерывает прогрев.','Прогрев не входит в аккаунты и ничего не нажимает. Если аккаунту нужен вход, выполните его заранее.'],
 ['Резервная копия','Сохраните данные до переезда','В разделе «Резервные копии» выберите папку на другом диске. Для лёгкой копии доступны «Создать сейчас» и расписание «Раз в сутки». Укажите, сколько последних копий хранить.','Для копии с данными сайтов откройте «Полная копия, с данными сайтов». Введите пароль дважды и нажмите «Создать полную копию». Храните пароль отдельно от файла.','Дождитесь сообщения о завершении. Если есть пропущенные файлы, закройте использующие их программы и повторите копирование.'],
 ['Перевод страниц','Подключите сервис перевода','Для LibreTranslate укажите адрес выбранного сервера. Для DeepL нужен ключ API. Выберите язык перевода.','Откройте общедоступную страницу с текстом и нажмите кнопку перевода. Для проверки лучше взять короткую статью, где текст можно выделить мышью.','Если перевода нет, проверьте доступность сервера, правильность ключа и лимит сервиса. Текст внутри фотографии не передаётся как обычный текст страницы.'],
 ['Если сайт не работает','Как локализовать причину','Запишите, на каком шаге возникает проблема. Сравните результат в другом браузере на том же подключении. Если ошибка повторяется в обоих, причина может быть в сети или самом сайте.','Проверьте страницу в новом профиле без расширений. Если помогло, вернитесь к своему профилю и проверяйте расширения по одному.','Если страницу ломает фильтр, добавьте временное исключение только для её домена. При сообщении об ошибке укажите ОС, версию Silas и шаги воспроизведения.'],
 ['Перенос данных','На другой компьютер','Сделайте полную резервную копию и сохраните её пароль отдельно. Если вам нужны только настройки, достаточно лёгкой копии.','Установите Silas на новом устройстве. В разделе «Резервные копии» выберите «Восстановить из файла». Сверьте дату, тип копии и число профилей.','Если всё верно, выберите «Восстановить и перезапустить». Проверьте доступ к сайтам до удаления исходной копии. Защищённые системой секреты могут потребовать повторного ввода.'],
 ['Обновление','Перед новой версией','Создайте резервную копию и закройте браузер. Скачайте новый пакет своей платформы и установите его в той же учётной записи.','Устанавливайте поверх существующей установки в той же учётной записи, не удаляйте старый SilasData от портативной версии. После обновления проверьте версию и данные профилей.']
])
for(const [target,label] of [['.keys','Горячие клавиши'],['.boundary','Данные профилей'],['.labnote','Замеры памяти']]){
 const el=$(target)
 index.push([label,label+' '+el.textContent,el,()=>{}])
}
const answers=[
 ['Можно ли открыть один сайт в разных профилях?','Да. В меню профиля выберите другую сессию и откройте тот же адрес. Если домен закреплён за конкретным профилем, Silas предложит перейти в него. Решение остаётся за вами.'],
 ['Что переносится при клонировании профиля?','Копируются настройки. У копии своё пустое хранилище сайтов, поэтому вход в аккаунт выполняется отдельно. Для переноса действующих сессий на свой компьютер используйте полную резервную копию.'],
 ['Можно ли восстановить номер Silas по почте?','Нет. Сохраните номер в менеджере паролей при первом запуске. Номер даёт доступ к аккаунту, поэтому его нельзя включать в скриншоты или публичные заявки.'],
 ['Чем отличаются чат и ИИ-агент?','Панель чата открывает сайт сервиса рядом со страницей. Агент получает задание и может взаимодействовать с вкладкой. Для него нужен API-ключ провайдера модели.'],
 ['Почему не работает расширение Chrome?','Сначала проверьте, что выбрана распакованная папка с manifest.json. Electron поддерживает только часть API расширений. Если расширение требует недоступный API, оно может загрузиться, но работать не полностью.'],

 ['Сколько профилей доступно бесплатно?','Лимита на число сохранённых профилей нет. Одновременно открытые вкладки расходуют память и процессор, поэтому количество активных профилей зависит от компьютера и сайтов.'],
 ['Чем отличаются режимы «Приватность» и «Антидетект»?','В «Приватности» отпечаток общий, и его значения нельзя менять. В «Антидетекте» у каждого профиля свой набор параметров устройства, который собирается из зерна профиля и не меняется между запусками. Любой параметр можно задать вручную. Silas не гарантирует, что сайт не распознает устройство или аккаунт.'],
 ['Что делает прогрев профиля?','В Pro профиль сам обходит несколько обычных сайтов в фоновых вкладках, листает страницы и делает паузы, набирая историю и cookies. Он ничего не нажимает, не ставит лайки, не комментирует, не подписывается и не входит в аккаунты.'],
 ['Что происходит со спящей вкладкой?','Silas выгружает страницу и сохраняет адрес вкладки. При возвращении страница загружается заново. Текст незавершённых форм может потеряться.'],
 ['Можно пользоваться без прокси?','Да. В таком профиле сайты увидят адрес обычного подключения. Прокси можно добавить позднее.'],
 ['Где хранятся данные?','На вашем компьютере. Обычные пути: %APPDATA%\\silas в Windows, ~/Library/Application Support/silas в macOS и ~/.config/silas в Linux. У старых портативных сборок Windows данные остаются в папке SilasData рядом с программой. В 1.0.3 отдельный Portable не выпускается.'],
 ['Есть синхронизация между компьютерами?','Для переноса между устройствами предусмотрены резервные копии. Синхронизация окон в Pro повторяет действия между выбранными открытыми окнами на одном устройстве.'],
 ['Что будет, если не продлить Pro?','Профили и настройки сохранятся. Платные инструменты станут недоступны. Перед продолжением работы проверьте настройки подключения профилей, которые использовали WireGuard.'],
 ['Сколько стоит перевод или ИИ?','Стоимость запросов зависит от выбранного сервиса. API-ключ агента и подписка на сторонний чат оплачиваются у соответствующего провайдера.'],
 ['Как связаться с разработчиками?','В разделе «Помочь проекту» ниже есть формы для ошибок, идей и приватных сообщений об уязвимостях.']
]
$('#questions').innerHTML=answers.map(([q,a])=>'<details><summary>'+q+'</summary><p>'+a+'</p></details>').join('')
answers.forEach(([q,a],i)=>{
 const item=$('#questions').children[i]
 index.push([q,q+' '+a,item,()=>item.open=true])
})
for(const [id,title] of [['activity','Сон вкладок и профилей'],['themes','Галерея тем'],['pro','Стоимость Silas Pro'],['about','О проекте'],['updates','Что нового'],['support','Помощь и поддержка'],['website-data','Данные на сайте'],['license','Лицензия и Pro']]){
 const section=document.getElementById(id)
 index.push([title,title+' '+section.textContent,section,()=>{}])
}
function searchSite(){
 const term=$('#find').value.trim().toLowerCase()
 const found=index.filter(([,text])=>text.toLowerCase().includes(term)).sort((a,b)=>Number(b[0].toLowerCase().includes(term))-Number(a[0].toLowerCase().includes(term)))
 const results=$('#results')
 results.replaceChildren()
 if(!found.length)results.innerHTML='<p>Ничего не найдено. Попробуйте «темы» или «VPN».</p>'
 for(const [title,,target,activate] of found){
    const b=document.createElement('button')
    b.className='row'
    b.innerHTML=esc(title)+ico('arrow')
    b.onclick=()=>{closePanel();expandDemo(false);activate();target.scrollIntoView({block:'start'})}
    results.append(b)
 }
}
