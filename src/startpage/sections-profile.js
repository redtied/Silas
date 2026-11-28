// Разделы профиля: Аккаунт / Отпечаток / Сеть и прокси. Работают с черновиком S.черновик (см. settings.js).
// ПАРОЛИ И 2FA в профильный JSON не попадают: поля ниже пишут их в d.parol / d.totp / d.proxyParol, а main кладёт
// в secrets.bin через safeStorage. Открытое значение с сервера приходит только по явному «Показать»/«Копировать».
const РЕЖИМЫ = { privatnost: слово('hdr.mode.privatnost'), profili: слово('hdr.mode.profili') }
const склонитьЯдра = (n) => (n % 10 === 1 && n % 100 !== 11 ? слово('sprof.yadro1') : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? слово('sprof.yadra') : слово('sprof.yader'))
// Источник значения приходит из main как служебное слово (его сравнивают по значению), а человеку нужен перевод
const ИСТОЧНИКИ = { 'вручную': 'fp.src.manual', 'по прокси': 'fp.src.proxy', 'системный': 'fp.src.system', 'из зерна': 'fp.src.seed' }
const названиеИсточника = (и) => (ИСТОЧНИКИ[и] ? слово(ИСТОЧНИКИ[и]) : (и ?? '—'))
let превьюАвыUrl = null

// Подпись общего значения: «из настроек Silas», пока человек поле не трогал, и «своё · вернуть к общему» после. Профиль хранит
// значение у себя целиком — подпись лишь говорит, откуда оно взялось. У старого профиля (нет svoi) подписей нет.
function строкаОбщая(ключ, имя, пояснение, контрол, пере) {
  const д = S.черновик, с = строка(имя, пояснение, контрол)
  if (!д.svoi) return с
  const р = элем('div', 'ruchnoy')
  if (!д.svoi.includes(ключ)) р.textContent = слово('sprof.izNastroekSilas')
  else {
    р.append(слово('sprof.svoe'))
    const u = элем('u', '', слово('sprof.vernutKObschemu'))
    u.onclick = () => { const о = S.настройки.новыйПрофиль; д[ключ] = ключ === 'mode' ? о.режим : о[ключ]; д.svoi = д.svoi.filter((к) => к !== ключ); отметить(); пере() }
    р.append(u)
  }
  с.firstChild.append(р)
  return с
}
const тронуть = (ключ) => { const д = S.черновик; if (д.svoi && !д.svoi.includes(ключ)) д.svoi.push(ключ) }

function урлПревьюАвы() {
  if (превьюАвыUrl) { URL.revokeObjectURL(превьюАвыUrl); превьюАвыUrl = null }
  const д = S.черновик
  if (д.png) return (превьюАвыUrl = URL.createObjectURL(new Blob([д.png], { type: 'image/png' })))
  return д.убрать ? '' : урлАвы(S.данные.avatarsUrl, S.данные.profile.avatar)
}

// Поле секрета: значение не показано, пока человек не попросил. Изменение пишет в черновик строку ('' = удалить секрет).
function секретноеПоле(имя, ширина = 200) {
  const д = S.черновик, есть = S.данные[имя]
  let показано = false
  const i = поле('', (v) => { д[имя] = v }, { ширина, тип: 'password', placeholder: есть ? слово('sprof.sohranen') : '' })
  const показать = кнопка(слово('acc.set.show'), async () => {
    if (показано) { i.type = 'password'; if (д[имя] === undefined) i.value = ''; показано = false; показать.textContent = слово('acc.set.show'); return }
    // значение подставляется программно: событие input не срабатывает, черновик остаётся «не менялся»
    if (д[имя] === undefined && есть) { const v = await мост.секрет(д.id, имя); if (v !== null) i.value = v }
    i.type = 'text'; показано = true; показать.textContent = слово('acc.set.hide')
  }, 'vybor')
  const копир = кнопка(слово('ctx.copy'), async () => {
    const v = д[имя] !== undefined ? д[имя] : (есть ? await мост.секрет(д.id, имя) : '')
    if (v) { try { await navigator.clipboard.writeText(v); копир.textContent = слово('acc.new.copied'); setTimeout(() => (копир.textContent = слово('ctx.copy')), 1500) } catch { /* буфер недоступен */ } }
  }, 'vybor')
  const o = элем('div', 'parol'); o.append(i, показать, копир)
  return o
}

const РАЗДЕЛЫ_ПРОФИЛЯ = {
  // ---------------- Профиль ----------------
  // Вкладка называется «Профиль», а не «Аккаунт»: аккаунт в приложении один — номер Silas (настройки Silas → Аккаунт).
  // Данных аккаунтов сайтов (почта, пароль, 2FA) здесь нет.
  akkaunt: {
    заг: слово('hdr.el.chip'), под: () => слово('sprof.profil', { p1: S.черновик?.name ?? '' }),
    тело() {
      const д = S.черновик
      const ава = оформитьАву(элем('span', 'ava'), д.metka, урлПревьюАвы(), 34)
      return [
        блок(слово('sprof.metka'), '',
          строка(слово('sprof.metkaIAvatarka'), слово('sprof.tsvetZalivkaIliSvoya'), ава, кнопка(слово('sprof.izmenit'), () => МЕТКА.открыть(
            { метка: д.metka, avatar: S.данные.profile.avatar, avatarsUrl: S.данные.avatarsUrl, png: д.png, убрать: д.убрать },
            (р) => { д.metka = р.metka; д.png = р.png; д.убрать = р.убрать; отметить(); обновить() }), 'vybor'))),
        блок(слово('hdr.el.chip'), '',
          строка(слово('sprof.nazvanie'), '', поле(д.name, (v) => { д.name = v; шапка() }, { max: 40 })),
          строка(слово('sprof.gruppa'), слово('sprof.dlyaFiltraVVse'), поле(д.gruppa, (v) => (д.gruppa = v), { max: 40, placeholder: слово('sprof.bezGruppy') }))),
        // Загрузки: своя папка у каждого профиля (по умолчанию «Загрузки/Silas/<имя>»): общая смешала бы то, что мы разделяем
        блок(слово('dl.title'), слово('sprof.papkaSvoyaUKazhdogo'),
          строка(слово('sprof.papkaZagruzok'), д.skachPapka || S.данные.skachDefault || '', (() => { const к = элем('div', 'parol'); к.append(кнопка(слово('sprof.vybrat'), async () => { const п = await мост.выбратьПапку(); if (п) { д.skachPapka = п; отметить(); обновить() } }, 'vybor')); if (д.skachPapka) к.append(кнопка(слово('sprof.sbrosit'), () => { д.skachPapka = ''; отметить(); обновить() }, 'vybor')); return к })()),
          строка(слово('sprof.vsegdaSprashivatKudaSohranyat'), слово('sprof.poUmolchaniyuVyklyuchenoFayly'), тумблер(д.skachSprashivat, (в) => { д.skachSprashivat = в; отметить() }))),
        // Самопроверка — вкладкой, а не здесь: в оверлее подмены отпечатка нет, и проверка показала бы настоящую машину
        блок(слово('pv.title'), слово('pv.openHint'), строка('', '', кнопка(слово('pv.open'), () => мост.открытьПроверку(), 'vybor'))),
        блоки_разрешений(д),
        блоки_паролей(),
        блоки_никогда(),
        ...блоки_истории(д),
        блоки_диска(д),
        блоки_куки(д),
        блок(слово('sprof.zametki'), '', (() => { const t = элем('textarea', 'pole'); t.value = д.notes; t.maxLength = 500; t.placeholder = слово('sprof.dlyaChegoProfilK'); t.addEventListener('input', () => { д.notes = t.value; отметить() }); return t })()),
        // Удаление — отдельно, внизу; последний профиль удалить нельзя (браузеру негде открывать вкладки)
        блок(слово('clone.title'), слово('clone.hint'), строка('', '', кнопка(слово('clone.go'), async () => { await мост.клонировать(S.данные.profile.id) }, 'vybor'))),
        S.данные.profiles.length > 1 ? блок(слово('sprof.udalenie'), слово('sprof.kukiParoliINastroyki'), кнопка(слово('sprof.udalitProfil'), () => показатьУдаление(), 'opasno')) : null,
      ]
    },
  },
  // ---------------- Отпечаток ----------------
  otpechatok: {
    заг: слово('sapp.otpechatok'), под: () => слово('sprof.profilRezhim', { p1: S.черновик?.name ?? '', p2: РЕЖИМЫ[S.черновик?.mode] ?? '' }),
    async готовить() { S.значения = await превьюОтпечатка() },
    тело() {
      const д = S.черновик, з = S.значения, о = S.опции, ручной = д.mode === 'profili'
      // [подпись, ключ в d.fp, показанное значение, варианты [значение, подпись], как выбрать в d.fp, как найти текущий вариант]
      const экр = о.screens.map((s, i) => [String(i), `${s.width} × ${s.height}`])
      const ПОЛЯ = [
        [слово('sapp.yazyki'), 'languages', з.languages, о.languages.map((л, i) => [String(i), л.join(', ')]), (v) => (д.fp.languages = о.languages[+v])],
        [слово('pv.screen'), 'screen', з.screen, экр, (v) => (д.fp.screen = { ...о.screens[+v] })],
        [слово('sapp.yadraProtsessora'), 'cores', з.cores, о.cores.map((n) => [String(n), `${n} ${склонитьЯдра(n)}`]), (v) => (д.fp.cores = +v)],
        [слово('sprof.pamyat'), 'memory', з.memory, о.memory.map((n) => [String(n), слово('sprof.gb', { n: n })]), (v) => (д.fp.memory = +v)],
        [слово('sapp.videokarta'), 'gpu', з.gpu, о.gpus.map((г, i) => [String(i), г]), (v) => (д.fp.gpu = +v)],
        [слово('pv.tz'), 'timezone', з.timezone, о.timezones.map((т) => [т, т]), (v) => (д.fp.timezone = v)],
      ]
      const менять = async () => { await обновитьПревью(); await обновить() }
      const строкаЗначения = ([подпись, ключ, показано, варианты, задать]) => {
        const вручную = д.fp[ключ] !== undefined
        const л = элем('div', 'levo'); л.append(элем('div', 'nm', подпись))
        let правая
        if (!ручной) {
          правая = элем('div', 'znachenie', показано)
        } else if (вручную) {
          const текущ = (варианты.find(([, т]) => т === показано) ?? варианты[0])[0]
          правая = выпадашка(варианты, текущ, (v) => { задать(v); отметить(); менять() }).el
          const р = элем('div', 'ruchnoy'); р.append(слово('sprof.vruchnuyu'))
          const u = элем('u', '', слово('sprof.vernutSluchaynoe')); u.onclick = () => { delete д.fp[ключ]; отметить(); менять() }
          р.append(u); л.append(р)
        } else {
          // Выпадашка с готовыми вариантами видна сразу: выбрал другое значение — поле стало «своим»; пока не трогал — из зерна
          const текущ = (варианты.find(([, т]) => т === показано) ?? варианты[0])[0]
          правая = выпадашка(варианты, текущ, (v) => { if (v === текущ) return; задать(v); отметить(); менять() }).el
          правая.dataset.z = ключ
          л.append(элем('div', 'ruchnoy', ключ === 'timezone' ? з.timezoneИсточник === 'системный' ? слово('sprof.sistemnyPoyasSist') : слово('sprof.sistemnyPoyas', { src: названиеИсточника(з.timezoneИсточник) }) : слово('sprof.sluchaynoeUProfilyaSvoe')))
        }
        const s = элем('div', 'stroka'); s.append(л, правая); return s
      }
      const режимы = элем('div', 'parol')
      for (const [к, т] of Object.entries(РЕЖИМЫ)) {
        режимы.append(кнопка(т, async () => { д.mode = к; тронуть('mode'); отметить(); await обновитьПревью(); await обновить() }, д.mode === к ? 'glavnaya' : ''))
      }
      const зерно = элем('div', 'parol'); зерно.append(элем('div', 'znachenie', з.seedHex))
      зерно.append(кнопка(слово('ctx.copy'), async () => { try { await navigator.clipboard.writeText(з.seedHex) } catch { /* буфер недоступен */ } }, 'vybor'))
      // Сводка согласованности: все слои отпечатка должны описывать одну машину в одной стране
      const сводка = блок(слово('pv.consTitle'), з.svodka.ok ? слово('sprof.vseShoditsyaUaZagolovki') : слово('sprof.estRashozhdeniyaSaytMozhet'),
        ...з.svodka.строки.map((с) => {
          // Статус — иконкой (inline-SVG), не символом: ✓ / ! / точка
          const знач = элем('div', 'znachenie'); знач.style.cssText = 'display:inline-flex;align-items:center;gap:6px'
          знач.append(svg(с.статус === 'ok' ? 'm5 12 5 5 9-10' : с.статус === 'warn' ? 'M12 7v6M12 17h.01' : 'M12 12h.01', 14, 2), с.значение)
          const ст = строка(с.имя, '', знач)
          if (с.статус === 'warn') ст.style.color = 'var(--danger)'
          return ст
        }))
      return [
        блок(слово('sprof.rezhim'), слово('sprof.privatnostOdinOtpechatokKak'),
          строкаОбщая('mode', слово('sapp.rezhimOtpechatka'), '', режимы, async () => { await обновитьПревью(); await обновить() })),        блок(слово('sprof.chtoViditSayt'), ручной ? слово('sprof.znacheniyaSobirayutsyaIzZerna') : слово('sprof.vRezhimePrivatnostOtpechatok'),
          ПОЛЯ.map(строкаЗначения),
          строка(слово('sprof.zerno'), ручной ? слово('sprof.odinITotZhe') : слово('sprof.vRezhimePrivatnostZerno'), зерно)),
        сводка,
        // Шаблон страны (Pro): язык, пояс и экран одним выбором. Работает только в «Антидетекте» — в «Приватности»
        // отпечаток общий и настраивать его нельзя по самой сути режима.
        ручной ? блоки_шablona(д) : null,
        ручной ? блок(слово('sprof.sgenerirovatZanovo'), слово('sprof.novoeZernoNovyyNabor'),
          кнопка(слово('sprof.sgenerirovatNovyyOtpechatok'), async () => {
            д.seed = await мост.новоеЗерно()
            // Ручные значения относятся к старому набору: сбрасываем, но пояс не трогаем — он про IP, а не про «устройство»
            const tz = д.fp.timezone; д.fp = tz ? { timezone: tz } : {}
            await обновитьПревью(); отметить(); await обновить()
            for (const el of document.querySelectorAll('[data-z]')) el.animate([{ opacity: 0, transform: 'translateX(6px)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' })
          }, 'glavnaya')) : null,
      ]
    },
  },

  // ---------------- Сеть и прокси ----------------
  set: {
    заг: слово('sprof.setIProksi'), под: () => слово('sprof.profil', { p1: S.черновик?.name ?? '' }),
    async готовить() { S.библ = await мост.проксиСписок(); S.впн = await мост.впнСписок(); S.значения = await превьюОтпечатка() },
    тело() {
      const д = S.черновик
      const пере = async () => { await обновитьПревью(); await обновить() }
      // ВПН стоит в ТОМ ЖЕ списке, что и прокси: для профиля это один вопрос — «через что я хожу». Туннель
      // поднимается внутри браузера и только для этого профиля (main/vpn.ts), системную сеть он не трогает.
      const впнСписок = (S.впн && S.впн.список) || []
      const режим = !д.proxy ? 'none' : д.proxy.tip === 'vpn' ? 'vpn:' + (д.proxy.vpn || '') : д.proxy.bibId !== undefined ? 'bib:' + д.proxy.bibId : 'manual'
      const варианты = [
        ['none', слово('sapp.bezProksi')],
        ...впнСписок.map((з) => ['vpn:' + з.имя, слово('vpn.vSpiske', { имя: з.имя })]),
        ...S.библ.map((з) => ['bib:' + з.id, `${з.geo ? з.geo.countryCode + ' · ' : ''}${з.host}:${з.port}`]),
        ['manual', слово('sprof.vpisatVruchnuyu')],
      ]
      const выбор = выпадашка(варианты, режим, async (v) => {
        if (v === 'none') { д.proxy = undefined; д.proxyGeo = undefined; д.proxyParol = undefined }
        else if (v.startsWith('vpn:')) { д.proxy = { tip: 'vpn', host: '127.0.0.1', port: 0, vpn: v.slice(4) }; д.proxyGeo = undefined; д.proxyParol = undefined }
        else if (v === 'manual') { д.proxy = { tip: 'http', host: '', port: 0 }; д.proxyGeo = undefined }
        else { const з = S.библ.find((x) => 'bib:' + x.id === v); д.proxy = { tip: з.tip, host: з.host, port: з.port, login: з.login, bibId: з.id }; д.proxyGeo = з.geo; д.proxyParol = undefined }
        S.проверка = ''; отметить(); await обновитьПревью(); await обновить()
      })
      const вручную = []
      // У ВПН нет ни хоста, ни порта, ни логина: туннель поднимается сам и отдаёт себя на 127.0.0.1 со случайным
      // портом. Эти поля для него — мусор на экране (и 8080 в них выглядел как настоящая настройка, которой он не
      // является). Показываем их только для прокси, вписанного руками.
      if (д.proxy && д.proxy.tip !== 'vpn' && д.proxy.bibId === undefined) {
        const p = д.proxy
        вручную.push(
          строка(слово('bk.s.type'), слово('sprof.socks5SLoginomIdet'),
            выпадашка([['http', 'HTTP'], ['socks5', 'SOCKS5']], p.tip, (v) => { p.tip = v; отметить() }).el),
          строка(слово('sprof.host'), '', поле(p.host, (v) => (p.host = v.trim()), { placeholder: '185.44.12.9' })),
          строка(слово('sprof.port'), '', поле(p.port || '', (v) => (p.port = Number(v) || 0), { ширина: 110, placeholder: '8080' })),
          строка(слово('sprof.login'), '', поле(p.login || '', (v) => (p.login = v || undefined))),
          строка(слово('sprof.parol'), '', секретноеПоле('proxyParol')),
        )
      }
      const г = д.proxyGeo
      const когда = (мс) => new Date(мс).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      const итог = S.проверка || (г ? слово('sprof.vneshniyIpMsPoyas', { ip: г.ip, country: г.country, p1: г.city ? ', ' + г.city : '', ms: г.ms, tz: г.tz, p2: когда(г.at) }) : слово('sprof.escheNeProveryalsya'))
      const статус = элем('div', 'pod', итог)
      const проверка = кнопка(слово('sapp.proverit'), async (e) => {
        const b = e.currentTarget; b.disabled = true; b.textContent = слово('sapp.proveryayu')
        const р = await мост.проксиПроверить({ profileId: д.id, proxy: д.proxy ? { ...д.proxy } : undefined, pass: д.proxyParol })
        if (р.ok) {
          if (д.proxy) д.proxyGeo = р.geo
          S.проверка = слово('sprof.vneshniyIp', { ip: р.geo.ip, country: р.geo.country, city: р.geo.city ? ', ' + р.geo.city : '', ms: р.geo.ms, tz: р.geo.tz }) + (д.proxy ? '' : слово('sprof.pryamoeSoedinenieProksiNe'))
        } else S.проверка = слово('sprof.neUdalos', { error: р.error })
        отметить(); await обновитьПревью(); await обновить()
      })
      const левый = элем('div', 'levo'); левый.append(элем('div', 'nm', слово('sprof.proverka')), статус)
      const стр = элем('div', 'stroka'); стр.append(левый, проверка)
      const пояс = S.значения
      // ВПН стоит в том же списке, что и прокси, но пока конфигов нет — выбирать нечего, и человек этого не видит.
      // Поэтому прямо здесь говорим, где они берутся, и ведём туда одной кнопкой (жалоба хозяина: «где впн выбрать»).
      const строкаВпн = впнСписок.length
        ? строка(слово('vpn.title'), слово('vpn.inList', { n: String(впнСписок.length) }), элем('div', 'znachenie', впнСписок.map((з) => з.имя).join(', ')))
        : строка(слово('vpn.title'), слово('vpn.noneYet'), кнопка(слово('vpn.addGo'), () => мост.настройкиПриложения('pro'), 'vybor'))

      return [
        блок(слово('pv.proxy'), слово('sprof.proksiZdesChtobyRazvesti'),
          строка(слово('sapp.proksi'), слово('sprof.izBibliotekiIliVpisat'), выбор.el), ...вручную, стр, строкаВпн,
          // Ротация: сайт не должен видеть у профиля один и тот же адрес изо дня в день. Меняем ТОЛЬКО на старте
          // профиля (когда живых вкладок нет), иначе часть вкладок осталась бы на прошлом адресе.
          строка(слово('rot.title'), S.библ.length ? слово('rot.hint') : слово('rot.empty'),
            тумблер(!!д.proxyRotaciya, (в) => { д.proxyRotaciya = в; отметить() })),
          строка('', '', кнопка(слово('rot.next'), () => {
            if (!S.библ.length) return
            const i = д.proxy && д.proxy.bibId !== undefined ? S.библ.findIndex((з) => з.id === д.proxy.bibId) : -1
            const з = S.библ[(i + 1) % S.библ.length]
            д.proxy = { tip: з.tip, host: з.host, port: з.port, login: з.login, bibId: з.id }
            д.proxyGeo = з.geo; д.proxyParol = undefined; S.проверка = ''
            отметить(); void обновитьПревью().then(обновить)
          }, 'vybor'))),
        блок(слово('sapp.soglasovanieSProksi'), слово('sprof.glavnayaProverkaAntidetektaIp'),
          строкаОбщая('sinhroPoyas', слово('sapp.chasovoyPoyasPodStranu'), д.fp.timezone ? слово('sprof.seychasZadanVruchnuyu', { timezone: д.fp.timezone }) : г ? слово('sprof.podstavitsyaAvtomaticheski', { tz: г.tz }) : слово('sprof.snachalaProverProksiStrana'),
            тумблер(д.sinhroPoyas, async (в) => { д.sinhroPoyas = в; тронуть('sinhroPoyas'); отметить(); await обновитьПревью(); await обновить() }), пере),
          строка(слово('sprof.seychasSaytUviditPoyas'), слово('sprof.istochnik', { p1: названиеИсточника(пояс?.timezoneИсточник) }), элем('div', 'znachenie', пояс?.timezone ?? '—')),
          // Язык — вторая нестыковка после пояса, и видна она даже без JS: Accept-Language уходит в каждом запросе
          строкаОбщая('sinhroYazyk', слово('pwd.lang'), д.fp.languages ? слово('pwd.langManual') : г ? слово('pwd.langAuto', { country: г.country }) : слово('pwd.langNoProxy'),
            тумблер(д.sinhroYazyk !== false, async (в) => { д.sinhroYazyk = в; тронуть('sinhroYazyk'); отметить(); await обновитьПревью(); await обновить() }), пере),
          строка(слово('pwd.langNow'), слово('pwd.langSource', { src: названиеИсточника(пояс?.languagesИсточник) }), элем('div', 'znachenie', пояс?.languages ?? '—')),
          строкаОбщая('geoPoStrane', слово('sapp.geolokatsiyaPoStraneProksi'), слово('sprof.tochkaRyadomSIp'),
            тумблер(д.geoPoStrane, async (в) => { д.geoPoStrane = в; тронуть('geoPoStrane'); отметить(); await обновитьПревью(); await обновить() }), пере)),
        // Кошелёк: сайты ЭТОГО профиля увидят window.ethereum, подписывать будет телефон (main/koshelek.ts).
        // По умолчанию выключен: сам факт наличия кошелька — заметный признак, и вешать его всем молча нельзя.
        блок(слово('wc.title'), слово('wc.profileBody'),
          строка(слово('wc.profileRow'), д.koshelek ? слово('wc.profileOn') : слово('wc.profileOff'),
            тумблер(!!д.koshelek, (в) => { д.koshelek = в; отметить(); void обновить() }))),
        блок('WebRTC', слово('sprof.zvonkiIVideosvyazProdolzhayut'),
          строкаОбщая('skrytWebrtc', слово('sapp.skryvatLokalnyeAdresaWebrtc'), слово('sprof.rekomenduetsyaOstavitVklyuchen'),
            тумблер(д.skrytWebrtc, async (в) => { д.skrytWebrtc = в; тронуть('skrytWebrtc'); отметить(); await обновитьПревью(); await обновить() }), пере)),
        блок('Client Hints', слово('sprof.zagolovkiSecChUa'),
          строкаОбщая('clientHints', слово('sapp.perepisyvatClientHints'), д.clientHints ? слово('sprof.vyklyuchatNeStoit') : слово('sprof.vyklyuchenoZagolovkiRazoydutsy'),
            тумблер(д.clientHints, async (в) => { д.clientHints = в; тронуть('clientHints'); отметить(); await обновитьПревью(); await обновить() }), пере)),      ]
    },
  },
}

function превьюПараметры() {
  const д = S.черновик
  return { id: д.id, mode: д.mode, seed: д.seed, fp: д.fp, proxy: д.proxy && д.proxy.tip !== 'net' ? { ...д.proxy } : undefined, proxyGeo: д.proxyGeo, sinhroPoyas: д.sinhroPoyas, sinhroYazyk: д.sinhroYazyk !== false, skrytWebrtc: д.skrytWebrtc }
}
const превьюОтпечатка = () => мост.превью(превьюПараметры())
async function обновитьПревью() { S.значения = await превьюОтпечатка() }
// ---- Разрешения сайтов профиля (main/permissions.ts): список выданного и запрещённого, «Отозвать» возвращает сайт к вопросу
function блоки_разрешений(д) {
  const место = элем('div'); место.textContent = ''
  const б = блок(слово('perm.title'), слово('perm.hint'), место)
  const рисовать = async () => {
    const сп = await мост.разрешенияСписок(S.данные.profile.id)
    место.replaceChildren()
    if (!сп.length) { место.append(элем('div', 'pusto', слово('perm.empty'))); return }
    for (const з of сп) {
      const нм = { media: слово('perm.n.media'), notifications: слово('perm.n.notifications'), 'clipboard-read': слово('perm.n.clipboard'), geolocation: слово('perm.n.geolocation') }[з.разрешение] || з.разрешение
      место.append(строка(з.origin, нм + ' · ' + (з.решение === 'allow' ? слово('perm.allowed') : слово('perm.denied')), кнопка(слово('perm.revoke'), async () => { await мост.разрешениеОтозвать(S.данные.profile.id, з.origin, з.разрешение); await рисовать() }, 'vybor')))
    }
  }
  рисовать()
  return б
}

// ---- Диск профиля: партиция и кэш отдельно, по папке партиции; «Очистить кэш». Лимита кэша на партицию Electron не даёт: чистка кэша спящего
// профиля — при засыпании (если больше лимита) и раз в сутки сна (main/sleep.ts).
function блоки_диска(д) {
  const размер = (б) => (б < 1048576 ? `${Math.round(б / 1024)} ${слово('dl.u.kb')}` : б < 1073741824 ? `${(б / 1048576).toFixed(1)} ${слово('dl.u.mb')}` : `${(б / 1073741824).toFixed(2)} ${слово('dl.u.gb')}`)
  const п = элем('div', 'znachenie', '…'), к = элем('div', 'znachenie', '…')
  const показать = (о) => { п.textContent = о ? размер(о.партиция) : '—'; к.textContent = о ? размер(о.кэш) : '—' }
  мост.дискПрофиля(S.данные.profile.id).then(показать)
  const очистить = кнопка(слово('disk.clear'), async (e) => { e.currentTarget.disabled = true; показать(await мост.кэшОчистить(S.данные.profile.id)); e.currentTarget.disabled = false }, 'vybor')
  return блок(слово('disk.title'), слово('disk.hint'), строка(слово('disk.partition'), слово('disk.partitionHint'), п), строка(слово('disk.cache'), слово('disk.cacheHint'), к), строка('', '', очистить))
}
// ---- Пароли сайтов этого профиля. Список БЕЗ паролей: сам пароль страница не получает никогда, в буфер его кладёт main
// (мост.парольСкопировать). Сохраняются пароли только с согласия человека — плашкой в шапке на каждый вход.
function блоки_паролей() {
  const список = элем('div'); const статус = элем('div', 'status')
  const нарисовать = async () => {
    список.replaceChildren()
    const все = await мост.пароли(S.данные.profile.id)
    if (!все.length) { список.append(элем('div', 'pusto', слово('pwd.empty'))); return }
    for (const з of все) {
      const х = элем('button', 'krest'); х.type = 'button'; х.title = слово('pwd.remove'); х.append(svg('m6 6 12 12M18 6 6 18', 13))
      х.onclick = async () => { await мост.парольУбрать(S.данные.profile.id, з.host, з.login); статус.textContent = ''; await нарисовать() }
      const к = элем('div', 'parol')
      к.append(кнопка(слово('pwd.copy'), async () => {
        const ок = await мост.парольСкопировать(S.данные.profile.id, з.host, з.login)
        статус.style.color = ок ? '' : 'var(--danger)'
        статус.textContent = слово(ок ? 'pwd.copied' : 'pwd.copyFail')
      }, 'vybor'), х)
      список.append(строка(з.host, з.login || слово('pwd.noLogin'), к))
    }
  }
  void нарисовать()
  return блок(слово('pwd.title'), слово('pwd.body'), список, статус)
}
// ---- Шаблон отпечатка по стране (Pro). Кладёт в черновик язык, пояс и экран — остальное от страны не зависит,
// и выдумывать «страновые» значения там, где их нет, значит давать профилю примету вместо маскировки.
function блоки_шablona(д) {
  const список = S.опции?.шаблоны ?? []
  if (!список.length) return null
  const страна = д.proxyGeo?.countryCode || ''
  const подходящий = список.find((ш) => ш.страна === страна)
  const вар = [['', слово('tpl.pick')], ...список.map((ш) => [ш.страна, слово('sapp.text', { имя: ш.имя, timezone: ш.timezone })])]
  const вып = выпадашка(вар, S.шаблонВыбран || страна || '', async (v) => {
    S.шаблонВыбран = v
    const ш = список.find((x) => x.страна === v)
    // «Не применять» — это не «ничего не делать», а СНЯТЬ шаблон: убрать ровно те три значения, которые он ставит,
    // и вернуть их к набору из зерна профиля. Раньше здесь стоял выход, и пункт молча не работал (жалоба хозяина).
    if (!ш) {
      const f = { ...(д.fp ?? {}) }
      delete f.languages; delete f.timezone; delete f.screen
      д.fp = f
    } else {
      д.fp = { ...(д.fp ?? {}), languages: [...ш.languages], timezone: ш.timezone, screen: { ...ш.screen } }
    }
    тронуть('fp'); отметить(); await обновитьПревью(); await обновить()
  })
  const по = подходящий ? слово('tpl.match', { имя: подходящий.имя }) : страна ? слово('tpl.noMatch', { код: страна }) : слово('tpl.noProxy')
  return блок(слово('tpl.title'), слово('tpl.body'), строка(слово('tpl.row'), по, вып.el))
}

// ---- История и закладки ЭТОГО профиля. Здесь, а не в настройках приложения: оба списка — свойство профиля, как куки
// и пароли, и человек приходит сюда именно за «что открывал этот профиль».
function блоки_истории(д) {
  const список = элем('div'); const закл = элем('div'); const статус = элем('div', 'status')
  const когда = (t) => new Date(t).toLocaleString()
  const нарисовать = async () => {
    const id = S.данные.profile.id
    список.replaceChildren(); закл.replaceChildren()
    const поиск = элем('input', 'pole')
    поиск.type = 'search'; поиск.placeholder = слово('hist.find'); поиск.value = S.истПоиск || ''
    // Перерисовываем не на каждую букву: на тысячах записей это дёргало бы список на слабой машине
    let т = null
    поиск.oninput = () => { S.истПоиск = поиск.value; clearTimeout(т); т = setTimeout(() => void нарисовать(), 250) }
    список.append(строка('', '', поиск))
    const ист = await мост.история(id, S.истПоиск || '')
    if (!ист.length) список.append(элем('div', 'pusto', слово('hist.empty')))
    for (const з of ист) {
      const х = элем('button', 'krest'); х.type = 'button'; х.title = слово('hist.remove'); х.append(svg('m6 6 12 12M18 6 6 18', 13))
      х.onclick = async () => { await мост.историюУбрать(id, з.url); await нарисовать() }
      const упр = элем('div', 'parol')
      упр.append(кнопка(слово('bm.open'), () => мост.открытьВВкладке(з.url), 'vybor'), х)
      список.append(строка(з.title || з.url, когда(з.когда) + ' · ' + з.url, упр))
    }
    const зс = await мост.закладки(id)
    if (!зс.length) закл.append(элем('div', 'pusto', слово('bm.empty')))
    for (const з of зс) {
      const х = элем('button', 'krest'); х.type = 'button'; х.title = слово('bm.remove'); х.append(svg('m6 6 12 12M18 6 6 18', 13))
      х.onclick = async () => { await мост.закладкуУбрать(id, з.url); await нарисовать() }
      const упр = элем('div', 'parol')
      упр.append(кнопка(слово('bm.open'), () => мост.открытьВВкладке(з.url), 'vybor'), х)
      закл.append(строка(з.title || з.url, з.url, упр))
    }
  }
  void нарисовать()
  const очистить = кнопка(слово('hist.clear'), async () => { await мост.историюОчистить(S.данные.profile.id); статус.textContent = слово('hist.cleared'); await нарисовать() }, 'opasno')
  return [
    блок(слово('hist.title'), слово('hist.body'),
      строка(слово('hist.off'), слово('hist.offHint'), тумблер(!!д.bezIstorii, (в) => { д.bezIstorii = в; отметить() })),
      список, строка('', '', очистить), статус),
    блок(слово('bm.title'), слово('bm.body'), закл),
  ]
}

// ---- Сайты, где человек сказал «никогда для этого сайта». Отдельным блоком, а не галочкой в списке паролей: решение
// принимается в плашке на лету, и единственное место, где его можно потом отменить, — этот список.
function блоки_никогда() {
  const список = элем('div')
  const нарисовать = async () => {
    список.replaceChildren()
    const хосты = await мост.парольНикогдаСписок(S.данные.profile.id)
    if (!хосты.length) { список.append(элем('div', 'pusto', слово('pwd.neverEmpty'))); return }
    for (const х of хосты) {
      список.append(строка(х, '', кнопка(слово('pwd.neverBack'), async () => { await мост.парольНикогда(S.данные.profile.id, х, false); await нарисовать() }, 'vybor')))
    }
  }
  void нарисовать()
  return блок(слово('pwd.neverTitle'), слово('pwd.neverSub'), список)
}

// ---- Импорт своих куки (JSON EditThisCookie / Netscape-txt). Основной путь для купленных аккаунтов. Страница разбирает и показывает, что внутри,
// ДО импорта; main повторяет разбор сам (страница — чужой процесс) и пишет в сессию именно ЭТОГО профиля. Куки не логируются и никуда не уходят.
function блоки_куки(д) {
  const поле_ = элем('textarea', 'pole'); поле_.placeholder = слово('ck.placeholder'); поле_.spellcheck = false; поле_.style.cssText = 'width:100%;height:110px;margin-top:6px'
  const итог = элем('div'); const статус = элем('div', 'status')
  let разбор = null
  const показать = () => {
    итог.replaceChildren(); статус.textContent = ''; разбор = null
    if (!поле_.value.trim()) return
    const р = КукиРазбор.разобратьКуки(поле_.value)
    разбор = р
    const с = КукиРазбор.сводкаКук(р.записи)
    if (!р.записи.length) { итог.append(элем('div', 'status', р.ошибки[0] || слово('ck.empty'))); итог.lastChild.style.color = 'var(--danger)'; return }
    const домены = с.поДоменам.slice(0, 8).map((x) => слово('sprof.text', { домен: x.домен, число: x.число })).join(', ') + (с.доменов > 8 ? слово('ck.more', { n: с.доменов - 8 }) : '')
    итог.append(
      строка(слово('ck.found'), слово('ck.format', { f: р.формат === 'json' ? 'JSON' : 'Netscape' }), элем('div', 'znachenie', String(с.всего))),
      строка(слово('ck.domains'), домены, элем('div', 'znachenie', String(с.доменов))),
      строка(слово('ck.flags'), слово('ck.flagsHint'), элем('div', 'znachenie', слово('ck.flagsValue', { h: с.httpOnly, s: с.сессионных, e: с.просроченных }))),
      строка(слово('ck.into'), '', элем('div', 'znachenie', S.черновик?.name ?? '')),
    )
    if (р.ошибки.length) { const е = элем('div', 'status', слово('ck.skipped', { n: р.ошибки.length }) + ' ' + р.ошибки.slice(0, 3).join('; ')); е.style.color = 'var(--danger)'; итог.append(е) }
    const кн = кнопка(слово('ck.go', { n: р.записи.length }), async (e) => {
      e.currentTarget.disabled = true; статус.style.color = ''; статус.textContent = слово('ck.working')
      try {
        const о = await мост.кукиИмпорт(S.данные.profile.id, р.записи)
        статус.textContent = слово('ck.done', { n: о.залито, m: о.пропущено }) + (о.ошибки?.length ? ' ' + о.ошибки.slice(0, 2).join('; ') : '')
      } catch { статус.style.color = 'var(--danger)'; статус.textContent = слово('ck.fail') }
      e.currentTarget.disabled = false
    }, 'opasnaya')
    итог.append(строка('', '', кн))
  }
  поле_.addEventListener('input', показать)
  // Файл можно бросить прямо на поле (cookies.txt или .json): читаем как текст у себя, нативного выбора файла нет
  поле_.addEventListener('dragover', (e) => e.preventDefault())
  поле_.addEventListener('drop', async (e) => { e.preventDefault(); const ф = e.dataTransfer?.files?.[0]; if (ф && ф.size <= 8 * 1048576) { поле_.value = await ф.text(); показать() } })
  return блок(слово('ck.title'), слово('ck.warn'), поле_, итог, статус)
}