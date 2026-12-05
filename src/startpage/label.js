// The "Mark and avatar" dialog: seven presets, "Custom color" (hex, fill type, sliders), a picture.
// All from design/proba-color.html. The native <input type=color> and the eyedropper are thrown out. HSL is the source of truth for the sliders;
// the profile stores the hex the user entered, and the one raised to visibility (visible) goes only to the edge and glow.
// From outside: MARK.open({ mark, avatar, avatarsUrl }, on) - on({ mark, png, remove }) on "Apply".
const LABEL = (() => {
  let color = PRESETS[0], type = 'solid', alphaVal = 0.6
  let face = { avatar: undefined, avatarsUrl: '', png: null, remove: false }
  let previewUrl = null
  let onApply = null
  const probeCircles = ['av-button', 'av-large']
  const label = () => ({ color: color, type: type, ...(type === 'glass' ? { alpha: alphaVal } : {}) })

  function redraw() {
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null }
    let url = ''
    if (face.png) url = previewUrl = URL.createObjectURL(new Blob([face.png], { type: 'image/png' }))
    else if (face.avatar && !face.remove) url = avatarUrl(face.avatarsUrl, face.avatar)
    styleAvatar($('face-prev'), label(), url)
    for (const id of probeCircles) styleAvatar($(id), label(), '')
    $('face-code').textContent = color
    const [h, s, l] = toHsl(color)
    $('s').style.setProperty('--pol', `linear-gradient(90deg, ${toHexColor(h, 0, l)}, ${toHexColor(h, 100, l)})`)
    $('l').style.setProperty('--pol', `linear-gradient(90deg, #000, ${toHexColor(h, s, 50)}, #fff)`)
    $('a').style.setProperty('--pol', `linear-gradient(90deg, transparent, ${color})`)
    $('caption').textContent = visibleOne2(color) === color ? '' : tr('mark.dark')
    for (const b of $('dots').children) b.setAttribute('aria-pressed', String(b.dataset.c === color))
    $('f-img-del').hidden = !(face.png || (face.avatar && !face.remove))
  }
  function captions() {
    $('v-h').textContent = $('h').value + '°'; $('v-s').textContent = $('s').value + '%'
    $('v-l').textContent = $('l').value + '%'; $('v-a').textContent = Math.round(alphaVal * 100) + '%'
  }
  function toHsl2(cc) { const [h, s, l] = toHsl(cc); $('h').value = h; $('s').value = s; $('l').value = l; captions() }
  function fromHsl() {
    color = toHexColor(+$('h').value, +$('s').value, +$('l').value)
    $('hex').value = color.slice(1); $('hexField').classList.remove('bad')
    captions(); redraw()
  }

  $('dots').replaceChildren(...PRESETS.map((c) => {
    const b = makeEl('button'); b.type = 'button'; b.dataset.c = c; b.title = c; b.style.setProperty('--pc', c); b.append(makeEl('i'))
    b.onclick = () => { color = c; $('hex').value = c.slice(1); $('hexField').classList.remove('bad'); toHsl2(c); redraw() }
    return b
  }))
  $('types').replaceChildren(...TYPES.map((kk) => {
    const b = makeEl('button', '', TYPE_NAMES[kk]); b.type = 'button'; b.dataset.k = kk
    b.onclick = () => {
      type = kk
      for (const dd of $('types').children) dd.setAttribute('aria-pressed', String(dd.dataset.k === type))
      $('block-alpha').hidden = type !== 'glass'
      redraw()
    }
    return b
  }))
  // Hex input: "#4EA3FF", "4ea3ff", "#abc". We do not parse rgb(): the sliders are for that. Invalid: only a red field edge.
  $('hex').addEventListener('input', () => {
    const cc = parse($('hex').value)
    $('hexField').classList.toggle('bad', !cc && $('hex').value.trim() !== '')
    if (cc) { color = cc; toHsl2(cc); redraw() }
  })
  for (const i of ['h', 's', 'l']) $(i).addEventListener('input', fromHsl)
  $('a').addEventListener('input', () => { alphaVal = +$('a').value / 100; captions(); redraw() })
  const smallWindow = (yes) => { $('dialog').hidden = !yes; $('f-open').setAttribute('aria-expanded', String(yes)) }
  $('f-open').onclick = () => smallWindow($('dialog').hidden)
  $('f-dialog-done').onclick = () => smallWindow(false)
  // Enter in the color row closes the little window and does not "apply" the whole dialog
  $('hex').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); smallWindow(false) } })

  // We shrink the picture here to 128x128 (centered, square): the page reads webp too, and a ready PNG of tens of KB goes to main.
  async function squeeze(bytes) {
    const bmp = await createImageBitmap(new Blob([bytes]))
    const s = Math.min(bmp.width, bmp.height), cv = document.createElement('canvas')
    cv.width = cv.height = 128
    cv.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 128, 128)
    bmp.close()
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'))
    return new Uint8Array(await blob.arrayBuffer())
  }
  $('f-img').onclick = async () => {
    const bytes = await window.silasStart.pickPicture()
    if (!bytes) return
    try { face.png = await squeeze(bytes); face.remove = false; $('err-mark').textContent = ''; redraw() }
    catch { $('err-mark').textContent = tr('mark.readFail') }
  }
  $('f-img-del').onclick = () => { face.png = null; face.remove = !!face.avatar; redraw() }

  const close = () => $('mveil').classList.remove('open')
  $('mark-cancel').onclick = close
  $('mveil').addEventListener('mousedown', (e) => { if (e.target === $('mveil')) close() })
  $('mark-done').onclick = () => { const rr = { mark: label(), png: face.png, remove: face.remove }; close(); if (onApply) onApply(rr) }

  return {
    // mark is already in the profile, avatar is a file name, png is a chosen but not yet saved picture (so the dialog remembers it)
    // colorOnly: the dialog as a color picker for the theme editor: without a picture, fill types and transparency (the same dialog, we do not write a second)
    open({ label: mm, avatar, avatarsUrl, png, remove }, on2, colorOnly = false) {
      const ch = cleanLabel(mm, { color: PRESETS[0], type: 'solid' })
      color = ch.color; type = ch.type; alphaVal = ch.alpha ?? 0.6
      face = { avatar, avatarsUrl, png: png || null, remove: !!remove }
      onApply = on2
      $('hex').value = color.slice(1); $('hexField').classList.remove('bad'); $('a').value = Math.round(alphaVal * 100)
      toHsl2(color)
      for (const dd of $('types').children) dd.setAttribute('aria-pressed', String(dd.dataset.k === type))
      $('block-alpha').hidden = type !== 'glass'
      $('err-mark').textContent = ''
      smallWindow(colorOnly); redraw()
      for (const id of ['f-img', 'f-img-del', 'types']) $(id).hidden = colorOnly || (id === 'f-img-del' && $(id).hidden)
      if (colorOnly) $('block-alpha').hidden = true
      $('mveil').classList.add('open')
    },
  }
})()