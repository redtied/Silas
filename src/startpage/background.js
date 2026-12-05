// The start page background from a theme file (a picture or video). The file name comes from a validated theme, the address is built by preload (window.silasTheme.media):
// there is no network here at all, only file:// from the media folder. The motif is turned off meanwhile: two backgrounds at once are not needed and load the CPU.
// Video: muted FOREVER (muted, no option), paused when the window is hidden/minimized/not in focus; on a frame drop an offer
// to stay on the first frame. Video is only the page background: cards and panels have no video layers (eight decoders would put the machine down).
const BG = (() => {
  const root = document.getElementById('background')
  let video = null, activeNow = true, timer = 0, currentOne = null, liveOne = null
  const staticKey = 'silas.backgroundStatika'
  const staticOne = () => { try { return localStorage.getItem(staticKey) === (currentOne?.file || '-') } catch { return false } }

  const refreshPlayback = () => {
    if (!video) return
    const play = activeNow && !document.hidden && !staticOne()
    if (play) { video.play().catch(() => {}) } else video_pause()
  }
  const video_pause = () => { if (video) { video.pause(); if (staticOne()) video.currentTime = 0 } }

  function tooltip(text, action) {
    root.querySelector('.background-tooltip')?.remove()
    const pp = document.createElement('div'); pp.className = 'background-tooltip'
    const tt = document.createElement('span'); tt.textContent = text
    const kk = document.createElement('button'); kk.type = 'button'; kk.textContent = action
    const zz = document.createElement('button'); zz.type = 'button'; zz.append(svg('m6 6 12 12M18 6 6 18', 14, 2)); zz.setAttribute('aria-label', tr('common.close'))
    zz.onclick = () => pp.remove()
    kk.onclick = () => { try { localStorage.setItem(staticKey, currentOne.file) } catch { /* without storage: just a pause until restart */ } pp.remove(); refreshPlayback(); if (video) video.currentTime = 0 }
    pp.append(tt, kk, zz); document.body.append(pp)
  }

  // Frame drop: we look at the share of dropped frames over ~6 seconds after start. More than a quarter: we honestly say so and offer a static one.
  function watchFrames() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (!video || video.paused || !video.getVideoPlaybackQuality) return
      const kk = video.getVideoPlaybackQuality()
      if (kk.totalVideoFrames > 60 && kk.droppedVideoFrames / kk.totalVideoFrames > 0.25) tooltip(tr('background.slow'), tr('background.firstFrame'))
    }, 6000)
  }

  function remove() {
    clearTimeout(timer)
    liveOne?.stop(); liveOne = null
    if (video) { video.pause(); video.removeAttribute('src'); video.load() }
    video = null; currentOne = null
    root.replaceChildren(); root.hidden = true
    document.querySelector('.background-tooltip')?.remove()
    document.documentElement.classList.remove('s-background')
  }

  function applyIt(tt) {
    remove()
    const ff = tt.backgroundPage
    const address = ff ? window.silasTheme?.media?.(ff.file) : ''
    if (!ff || !address) return false
    currentOne = ff
    root.hidden = false
    document.documentElement.classList.add('s-background')
    const layer = document.createElement('div'); layer.className = 'background-layer'
    layer.style.filter = ff.blur > 0 ? `blur(${ff.blur}px)` : ''
    if (ff.blur > 0) layer.style.transform = 'scale(1.06)' // the edges of the blurred layer would otherwise lighten
    const pos = `${ff.x}% ${ff.y}%`
    if (/\.(mp4|webm)$/i.test(ff.file)) {
      video = document.createElement('video')
      video.muted = true; video.defaultMuted = true; video.volume = 0 // there is no sound at all, and no "turn on" option either
      video.loop = true; video.playsInline = true; video.autoplay = true; video.disablePictureInPicture = true; video.preload = 'auto'
      video.setAttribute('muted', ''); video.controls = false
      video.style.objectFit = ff.mode === 'contain' ? 'contain' : 'cover'; video.style.objectPosition = pos
      video.onerror = () => remove() // the file vanished: just a clean background, not a broken picture
      video.src = address
      layer.append(video)
      video.addEventListener('playing', watchFrames, { once: true })
      refreshPlayback()
    } else {
      if (ff.live > 0 && typeof BACKGROUND_LIVE !== 'undefined') {
        // Live picture: a shader instead of <img>. If it failed (no WebGL, the file vanished) the ordinary picture below remains.
        const mineFem = ff
        BACKGROUND_LIVE.create(layer, ff).then((zh) => { if (currentOne !== mineFem) { zh?.stop(); return } if (zh) { liveOne = zh; layer.querySelector('img')?.remove() } }).catch(() => {})
      }
      const ii = document.createElement('img'); ii.alt = ''; ii.draggable = false
      if (ff.mode === 'tile') { layer.style.backgroundImage = `url("${address}")`; layer.style.backgroundRepeat = 'repeat'; layer.style.backgroundPosition = pos }
      else { ii.style.objectFit = ff.mode === 'contain' ? 'contain' : 'cover'; ii.style.objectPosition = pos; ii.src = address; layer.append(ii) }
      ii.onerror = () => remove()
    }
    const dim = document.createElement('div'); dim.className = 'background-zat'; dim.style.background = `color-mix(in srgb, var(--bg) ${ff.dim}%, transparent)`
    root.append(layer, dim)
    return true
  }

  document.addEventListener('visibilitychange', refreshPlayback)
  window.silasTheme?.onActivity?.((aa) => { activeNow = aa; refreshPlayback() })
  return { applyIt, has: () => !!currentOne, video: () => video }
})()
