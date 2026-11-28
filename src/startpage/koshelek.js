// Кошелёк в боковой панели: QR для связи с телефоном, счёт, сеть и список сайтов, которые его спрашивали.
// Приватных ключей тут нет и быть не может — подписывает кошелёк на телефоне (main/koshelek.ts).
const K = { с: null, статус: '' }

const перечитать = async () => { K.с = await мост.кошСост(); нарисовать() }
const коротко = (а) => (а && а.length > 14 ? а.slice(0, 8) + '…' + а.slice(-6) : а || '')
const ИМЕНА_СЕТЕЙ = { '0x1': 'Ethereum', '0x89': 'Polygon', '0x38': 'BNB Chain', '0xa4b1': 'Arbitrum', '0xa': 'Optimism', '0x2105': 'Base' }

/** QR рисуем из матрицы, посчитанной в main (строки из '0' и '1') — ровно как на экране оплаты. */
function qr(строки) {
  const n = строки.length
  const c = элем('canvas', 'k-qr')
  c.width = c.height = n
  const g = c.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, n, n)
  g.fillStyle = '#000'
  for (let r = 0; r < n; r++) for (let x = 0; x < n; x++) if (строки[r][x] === '1') g.fillRect(x, r, 1, 1)
  return c
}

function шаг(номер, текст) {
  const р = элем('div', 'k-shag')
  р.append(элем('b', '', String(номер)), элем('span', '', текст))
  return р
}

function нарисовать() {
  const корень = document.getElementById('kosh')
  if (!K.с) { корень.replaceChildren(элем('div', 'c-pusto-txt', слово('wc.wait'))); return }
  const с = K.с
  const э = элем('div', 'c-ekran')
  const верх = элем('div', 'c-verh')
  верх.append(элем('div', 'c-imya', слово('wc.title')))
  э.append(верх)

  if (!с.настроен) {
    э.append(элем('div', 'c-pusto-txt', слово('wc.noProjectLong')))
    корень.replaceChildren(э)
    return
  }

  if (с.связан) {
    const строка1 = элем('div', 'k-schet')
    const код = элем('code', '', коротко(с.адрес)); код.title = с.адрес
    строка1.append(элем('span', 'k-tochka'), код, элем('span', 'k-set', ИМЕНА_СЕТЕЙ[с.сеть] || с.сеть))
    э.append(строка1)
    э.append(элем('div', 'c-pusto-txt', слово('wc.connected')))
    if (с.сайты.length) э.append(элем('div', 'k-sayty', слово('wc.sites') + ' ' + с.сайты.join(', ')))
    const ряд = элем('div', 'c-ryad'); ряд.style.padding = '0 14px 12px'
    const отв = элем('button', 'c-knopka', слово('wc.unlink')); отв.type = 'button'
    отв.onclick = async () => { await мост.кошОтвязать(); await перечитать() }
    ряд.append(отв)
    э.append(ряд)
  } else if (с.ждём && с.qr.length) {
    э.append(qr(с.qr))
    э.append(шаг(1, слово('wc.step1')), шаг(2, слово('wc.step2')), шаг(3, слово('wc.step3')))
  } else {
    э.append(элем('div', 'c-pusto-txt', слово('wc.body')))
    const ряд = элем('div', 'c-ryad'); ряд.style.padding = '0 14px 12px'
    const св = элем('button', 'c-knopka c-glav', слово('wc.link')); св.type = 'button'
    св.onclick = async () => {
      св.disabled = true
      const р = await мост.кошСвязать()
      K.статус = р && р.ошибка ? р.ошибка : ''
      await перечитать()
    }
    ряд.append(св)
    э.append(ряд)
  }
  if (с.беда || K.статус) э.append(элем('div', 'c-status', с.беда || K.статус))
  корень.replaceChildren(э)
}

мост.наКошелёк(() => { void перечитать() })
void перечитать()
