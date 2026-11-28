// МОТИВ «galaktika» — спиральная галактика, ЧЁРНО-БЕЛАЯ: цвет в интерфейсе живёт только на метках профилей.
//  • Форма: логарифмическая спираль r = a·e^(bθ), рукава со сдвигом 360°/N; точка ложится на рукав плюс поперечный разброс по Гауссу,
//    σ растёт от центра к краю (у ядра рукава узкие, к краю размазываются). Диск наклонён: по вертикали сжат до 0.38 — эллипс.
//    Центр смещён к (0.42 ширины, 0.46 высоты), чтобы композиция не была симметричной.
//  • Плотность падает от центра наружу экспоненциально (в ядре точки почти сливаются), плюс гало одиночных точек вне диска.
//  • Цвет: белый с разной прозрачностью, у дальних слоёв едва заметный холодный стальной оттенок (--steel темы). Цветных точек нет.
//  • Пять слоёв глубины: дальние 1–2 px, размытые и тусклые (альфа ~0.08), ближние 3–5 px, резкие и яркие (~0.9). Размытие ЗАПЕЧЕНО
//    в спрайты в OffscreenCanvas, в кадре фильтров нет. Ядро и центральные точки рисуются режимом 'lighter' (свет складывается).
//  • Туманность: три очень размытых белых пятна вдоль рукавов (альфа 0.04).
//  • Движение: жёсткое вращение всей системы ~0.015 рад/с (дифференциальное не берём — рукава размотались бы за минуту) и лёгкий
//    параллакс за курсором: дальние слои почти стоят, ближние смещаются на 10–14 px. Без рывков и без мерцания точек.
//  • Связи: тонкие линии (0.5 px, альфа 0.06) между соседними точками ближних слоёв и только в радиусе ядра.
//  • Потолок 1200 точек; кадр дольше ~20 мс (< 50 fps) — доля точек снижается на 15% до 25%, вверх не растёт.
МОТИВЫ.galaktika = { sozdat(c, н, о) {
  const g = c.getContext('2d')
  const ВСЕГО = Math.min(1200, Math.max(100, н.tochek ?? 1200)), РУКАВОВ = н.rukavov ?? 3, СКОРОСТЬ = (н.skorost ?? 0.015)
  const ПАРАЛЛАКС = н.parallaks ?? 0.5, ЯРКОСТЬ = н.svechenie ?? 1, СВЯЗИ = н.svyazi !== false
  const тихо = matchMedia('(prefers-reduced-motion: reduce)').matches
  const ТЕКСТ = о.текст || цветТемы('--text', '#f2f2f5'), СТАЛЬ = о.steel || цветТемы('--steel', '#8e8e96')
  const hex = (с) => { const x = с.length === 4 ? '#' + [1, 2, 3].map((i) => с[i] + с[i]).join('') : с; return [parseInt(x.slice(1, 3), 16), parseInt(x.slice(3, 5), 16), parseInt(x.slice(5, 7), 16)] }
  const белый = hex(ТЕКСТ), сталь = hex(СТАЛЬ)
  const б = 0.22 // коэффициент log-спирали: угол закрутки ~12.4°, примерно 2.5 оборота от ядра к краю

  let W = 0, H = 0, cx = 0, cy = 0, Rx = 0, Ry = 0
  let доля = 1, поворот = 0
  let мx = 0, мy = 0, пx = 0, пy = 0 // цель и сглаженное смещение параллакса, -1..1

  // Слои 0 (дальний) … 4 (ближний): радиус точки, запечённое размытие, альфа, доля точек, сдвиг параллакса в px, примесь стали
  const СЛОИ = [
    { р: 1.0, bl: 1.2, a: .08, вес: .44, п: 0.5, ст: .8 }, { р: 1.5, bl: .8, a: .2, вес: .29, п: 3, ст: .55 }, { р: 2.2, bl: .4, a: .4, вес: .15, п: 6, ст: .3 },
    { р: 3.2, bl: 0, a: .68, вес: .08, п: 10, ст: .1 }, { р: 4.4, bl: 0, a: .9, вес: .04, п: 14, ст: 0 },
  ]
  // Спрайт точки: мягкий ореол, внутри плотнее. Цвет — белый с примесью стали у дальних. Размытие запечено один раз.
  const спрайт = (сл) => {
    const S = Math.ceil((сл.р * 4 + сл.bl * 6)) | 1, o = new OffscreenCanvas(S, S), og = o.getContext('2d')
    const ц = смесь(белый, сталь, сл.ст)
    const гр = og.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
    гр.addColorStop(0, `rgba(${ц},1)`); гр.addColorStop(Math.min(.8, (сл.р / (S / 2)) * 0.75), `rgba(${ц},.85)`); гр.addColorStop(1, `rgba(${ц},0)`)
    if (сл.bl) og.filter = `blur(${сл.bl}px)`
    og.fillStyle = гр; og.fillRect(0, 0, S, S)
    return o
  }
  function смесь(a, b2, k) { return a.map((v, i) => Math.round(v + (b2[i] - v) * k)) }
  const спрайты = СЛОИ.map(спрайт)
  // Мягкое пятно для ядра и туманности (белое, радиальное, большое — размытие в самом градиенте)
  const пятно = (S, ярк) => {
    const o = new OffscreenCanvas(S, S), og = o.getContext('2d'), гр = og.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
    гр.addColorStop(0, `rgba(${белый},${ярк})`); гр.addColorStop(.25, `rgba(${белый},${ярк * .45})`); гр.addColorStop(.6, `rgba(${белый},${ярк * .1})`); гр.addColorStop(1, `rgba(${белый},0)`)
    og.fillStyle = гр; og.fillRect(0, 0, S, S); return o
  }
  const ядро = пятно(256, 1), туман = пятно(256, 1)

  // --- узлы в полярных координатах диска (r — доля радиуса, θ — угол без вращения)
  const гаусс = () => (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 0.58 // ≈ N(0,1)
  const K = 2.6 // скорость экспоненциального спада плотности: е^(-K·r)
  const спираль = (r) => Math.log(r) / б // θ(r) для log-спирали при R=1 на краю
  const слои = СЛОИ.map(() => [])
  const nГало = Math.round(ВСЕГО * 0.05)
  for (let i = 0; i < ВСЕГО; i++) {
    let k = Math.random(), л = 0
    for (; л < 4; л++) { if (k < СЛОИ[л].вес) break; k -= СЛОИ[л].вес }
    let r, th
    if (i < nГало) {
      л = Math.random() < 0.7 ? 0 : 1 // гало — только дальние тусклые слои, без ярких крупных точек
 // гало: одиночные точки вне диска и у его края, без привязки к рукавам
      r = 0.9 + Math.random() * 0.7; th = Math.random() * Math.PI * 2
    } else {
      // обратная функция экспоненциального распределения: плотность падает от центра наружу
      r = Math.max(0.025, -Math.log(1 - Math.random() * (1 - Math.exp(-K))) / K)
      const рукав = i % РУКАВОВ
      // поперечный разброс: σ узкое у ядра, широкое у края (в угле; поперёк рукава это σθ·r)
      th = спираль(r) + (рукав / РУКАВОВ) * Math.PI * 2 + гаусс() * (0.07 + 0.34 * r)
    }
    слои[л].push({ r, th, x: 0, y: 0, мало: false })
  }
  // Связи: ближние слои (3, 4), только в радиусе ядра, только соседние (до 2 соседей)
  const связи = [[], []]
  if (СВЯЗИ) for (let k = 0; k < 2; k++) {
    const у = слои[3 + k]
    for (let i = 0; i < у.length; i++) {
      if (у[i].r > 0.3) continue
      let найдено = 0
      for (let j = i + 1; j < у.length && найдено < 2; j++) {
        if (у[j].r > 0.3) continue
        const ax = у[i].r * Math.cos(у[i].th) - у[j].r * Math.cos(у[j].th), ay = у[i].r * Math.sin(у[i].th) - у[j].r * Math.sin(у[j].th)
        if (ax * ax + ay * ay < 0.06 * 0.06) { связи[k].push([i, j]); найдено++ }
      }
    }
  }
  // Туманность: три пятна вдоль рукавов
  const облака = [0, 1, 2].map((i) => { const r = 0.28 + 0.2 * i; return { r, th: спираль(r) + (i / 3) * Math.PI * 2, s: 0.5 + i * 0.12 } })

  function размер() {
    W = c.width = c.clientWidth || innerWidth; H = c.height = c.clientHeight || innerHeight
    cx = W * 0.42; cy = H * 0.46 // центр смещён: композиция несимметрична
    Rx = W * 0.5; Ry = Rx * 0.38 // диск наклонён: по вертикали 0.38 от ширины
    if (тихо) кадр(0, 0)
  }

  function кадр(t, dt) {
    g.clearRect(0, 0, W, H)
    if (!тихо) {
      поворот += СКОРОСТЬ * dt * (о.zamedlit() ? 0.25 : 1)
      пx += (мx - пx) * Math.min(1, dt * 2.5); пy += (мy - пy) * Math.min(1, dt * 2.5) // плавно, без рывков
    }
    const cs = Math.cos(поворот), sn = Math.sin(поворот)
    const поз = (r, th) => { const a = th + поворот; return [Math.cos(a) * r * Rx, Math.sin(a) * r * Ry] } // жёсткий поворот диска, потом вертикаль уже сжата Ry
    g.globalCompositeOperation = 'source-over'
    // туманность
    g.globalAlpha = 0.04 * ЯРКОСТЬ
    for (const о2 of облака) { const [x, y] = поз(о2.r, о2.th), S = Rx * о2.s; g.drawImage(туман, cx + x - S / 2, cy + y - S * 0.2, S, S * 0.4) }
    for (let л = 0; л < 5; л++) {
      const сл = СЛОИ[л], у = слои[л], n = Math.floor(у.length * доля), спр = спрайты[л], размС = спр.width
      const ox = cx + пx * сл.п, oy = cy + пy * сл.п * 0.7
      for (let i = 0; i < n; i++) {
        const u = у[i], [x, y] = поз(u.r, u.th)
        u.x = ox + x; u.y = oy + y
        // ядро: центральные точки складываются светом ('lighter') — получается белое сияние; остальные обычные
        const вЯдре = u.r < 0.14 && л < 3 // свет складывается у дальних и средних слоёв; ближние крупные остаются резкими
        g.globalCompositeOperation = вЯдре ? 'lighter' : 'source-over'
        g.globalAlpha = Math.min(1, сл.a * ЯРКОСТЬ * (вЯдре ? 0.7 : 1))
        g.drawImage(спр, u.x - размС / 2, u.y - размС / 2)
      }
      if (л >= 3 && связи[л - 3].length) {
        g.globalCompositeOperation = 'source-over'
        g.globalAlpha = 0.06; g.lineWidth = 0.5; g.strokeStyle = ТЕКСТ
        g.beginPath()
        for (const [i, j] of связи[л - 3]) { if (i >= n || j >= n) continue; g.moveTo(у[i].x, у[i].y); g.lineTo(у[j].x, у[j].y) }
        g.stroke()
      }
    }
    // Ядро: большое белое сияние, 'lighter'
    g.globalCompositeOperation = 'lighter'
    g.globalAlpha = 0.85 * Math.min(1.3, ЯРКОСТЬ)
    const Sя = Rx * 0.34; g.drawImage(ядро, cx + пx * 4 - Sя / 2, cy + пy * 3 - Sя * 0.2, Sя, Sя * 0.4)
    g.globalAlpha = 0.5 * Math.min(1.3, ЯРКОСТЬ); const Sм = Rx * 0.12; g.drawImage(ядро, cx + пx * 4 - Sм / 2, cy + пy * 3 - Sм / 2, Sм, Sм)
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1
  }

  const дв = (e) => { мx = (e.clientX / innerWidth - 0.5) * 2; мy = (e.clientY / innerHeight - 0.5) * 2 }
  if (!тихо && !о.миниатюра) addEventListener('pointermove', дв)
  addEventListener('resize', размер)
  размер()
  const цикл = запуститьЦикл(c, кадр, { медленно: о.zamedlit, порогМс: 20, приПросадке: () => { if (доля > 0.25) доля = Math.max(0.25, доля * 0.85) } })
  return {
    stop() { цикл.stop(); removeEventListener('pointermove', дв); removeEventListener('resize', размер) },
    resize() { размер() },
    get точек() { return слои.reduce((s, у) => s + Math.floor(у.length * доля), 0) },
  }
} }
