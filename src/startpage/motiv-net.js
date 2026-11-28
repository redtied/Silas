// МОТИВ «net»: просто фон без анимации — для слабых машин. Один статичный кадр на resize: мягкая виньетка цвета ton и (по
// желанию) редкая точечная сетка. Ни цикла, ни частиц: процессор не работает вообще.
МОТИВЫ.net = { sozdat(c, н, о) {
  const g = c.getContext('2d')
  const тон = н.ton || о.steel || цветТемы('--steel', '#8e8e96'), СЕТКА = н.setka !== false
  function размер() {
    const W = c.width = c.clientWidth || innerWidth, H = c.height = c.clientHeight || innerHeight
    g.clearRect(0, 0, W, H)
    const гр = g.createRadialGradient(W / 2, H * 0.4, 0, W / 2, H * 0.4, Math.max(W, H) * 0.7)
    гр.addColorStop(0, тон + '2e'); гр.addColorStop(1, тон + '00') // #rrggbb + альфа-байт; тон приходит нормализованным (#rrggbb)
    g.fillStyle = гр; g.fillRect(0, 0, W, H)
    if (СЕТКА) {
      const шаг = о.миниатюра ? 14 : 36
      g.fillStyle = тон + '33'
      for (let y = шаг / 2; y < H; y += шаг) for (let x = шаг / 2; x < W; x += шаг) g.fillRect(x, y, 1.2, 1.2)
    }
  }
  addEventListener('resize', размер); размер()
  return { stop() { removeEventListener('resize', размер) }, resize() { размер() } }
} }
