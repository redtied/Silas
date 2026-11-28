// Фон стартовой из файла темы (картинка или видео). Имя файла приходит из проверенной темы, адрес строит прелоад (window.silasTheme.медиа):
// сети здесь нет вообще, только file:// из папки медиа. Мотив при этом гасится — два фона разом не нужны и грузят процессор.
// Видео: без звука НАВСЕГДА (muted, без опции), пауза при скрытом/свёрнутом/не в фокусе окне; при просадке кадров — предложение
// остаться на первом кадре. Видео — только фон страницы: у карточек и панелей видеослоёв нет (восемь декодеров положат машину).
const ФОН = (() => {
  const корень = document.getElementById('fon')
  let видео = null, активно = true, таймер = 0, текущий = null
  const ключСтатики = 'silas.fonStatika'
  const статика = () => { try { return localStorage.getItem(ключСтатики) === (текущий?.file || '-') } catch { return false } }

  const обновитьВоспроизведение = () => {
    if (!видео) return
    const играть = активно && !document.hidden && !статика()
    if (играть) { видео.play().catch(() => {}) } else video_pause()
  }
  const video_pause = () => { if (видео) { видео.pause(); if (статика()) видео.currentTime = 0 } }

  function подсказка(текст, действие) {
    корень.querySelector('.fon-podskazka')?.remove()
    const п = document.createElement('div'); п.className = 'fon-podskazka'
    const т = document.createElement('span'); т.textContent = текст
    const к = document.createElement('button'); к.type = 'button'; к.textContent = действие
    const з = document.createElement('button'); з.type = 'button'; з.append(svg('m6 6 12 12M18 6 6 18', 14, 2)); з.setAttribute('aria-label', слово('common.close'))
    з.onclick = () => п.remove()
    к.onclick = () => { try { localStorage.setItem(ключСтатики, текущий.file) } catch { /* без хранилища — просто пауза до перезапуска */ } п.remove(); обновитьВоспроизведение(); if (видео) видео.currentTime = 0 }
    п.append(т, к, з); document.body.append(п)
  }

  // Просадка кадров: смотрим долю пропущенных кадров за ~6 секунд после старта. Больше четверти — честно говорим и предлагаем статику.
  function следитьЗаКадрами() {
    clearTimeout(таймер)
    таймер = setTimeout(() => {
      if (!видео || видео.paused || !видео.getVideoPlaybackQuality) return
      const к = видео.getVideoPlaybackQuality()
      if (к.totalVideoFrames > 60 && к.droppedVideoFrames / к.totalVideoFrames > 0.25) подсказка(слово('fon.slow'), слово('fon.firstFrame'))
    }, 6000)
  }

  function убрать() {
    clearTimeout(таймер)
    if (видео) { видео.pause(); видео.removeAttribute('src'); видео.load() }
    видео = null; текущий = null
    корень.replaceChildren(); корень.hidden = true
    document.querySelector('.fon-podskazka')?.remove()
    document.documentElement.classList.remove('s-fonom')
  }

  function применить(т) {
    убрать()
    const ф = т.fonStranicy
    const адрес = ф ? window.silasTheme?.медиа?.(ф.file) : ''
    if (!ф || !адрес) return false
    текущий = ф
    корень.hidden = false
    document.documentElement.classList.add('s-fonom')
    const слой = document.createElement('div'); слой.className = 'fon-sloy'
    слой.style.filter = ф.razmytie > 0 ? `blur(${ф.razmytie}px)` : ''
    if (ф.razmytie > 0) слой.style.transform = 'scale(1.06)' // края размытого слоя иначе светлеют
    const поз = `${ф.x}% ${ф.y}%`
    if (/\.(mp4|webm)$/i.test(ф.file)) {
      видео = document.createElement('video')
      видео.muted = true; видео.defaultMuted = true; видео.volume = 0 // звука нет совсем, опции «включить» тоже
      видео.loop = true; видео.playsInline = true; видео.autoplay = true; видео.disablePictureInPicture = true; видео.preload = 'auto'
      видео.setAttribute('muted', ''); видео.controls = false
      видео.style.objectFit = ф.rezhim === 'contain' ? 'contain' : 'cover'; видео.style.objectPosition = поз
      видео.onerror = () => убрать() // файл пропал — просто чистый фон, а не битая картинка
      видео.src = адрес
      слой.append(видео)
      видео.addEventListener('playing', следитьЗаКадрами, { once: true })
      обновитьВоспроизведение()
    } else {
      const и = document.createElement('img'); и.alt = ''; и.draggable = false
      if (ф.rezhim === 'plitka') { слой.style.backgroundImage = `url("${адрес}")`; слой.style.backgroundRepeat = 'repeat'; слой.style.backgroundPosition = поз }
      else { и.style.objectFit = ф.rezhim === 'contain' ? 'contain' : 'cover'; и.style.objectPosition = поз; и.src = адрес; слой.append(и) }
      и.onerror = () => убрать()
    }
    const зат = document.createElement('div'); зат.className = 'fon-zat'; зат.style.background = `color-mix(in srgb, var(--bg) ${ф.zatemnenie}%, transparent)`
    корень.append(слой, зат)
    return true
  }

  document.addEventListener('visibilitychange', обновитьВоспроизведение)
  window.silasTheme?.наАктивность?.((а) => { активно = а; обновитьВоспроизведение() })
  return { применить, есть: () => !!текущий, видео: () => видео }
})()
