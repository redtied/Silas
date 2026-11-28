// «В каком профиле открыть ссылку?» — для ссылок из системы. Адрес приходит состоянием из main (поле «элемент»). Домен показываем целиком и первым
// (punycode, как на плашке адреса): от этого решения зависит, с какого IP и в каком аккаунте человек зайдёт на сайт.
// Профиль за человека не выбирается: список без предвыбора. Галочка «запомнить для домена» создаёт правило сайта (site-rules.ts).
const S = { url: '', профили: [], запомнить: false, запрос: '' }
const хостТекстом = (u) => { try { return new URL(u).host } catch { return u } }

function нарисовать() {
  const т = $('w-telo'); т.replaceChildren()
  const хост = хостТекстом(S.url)
  const галка = элем('button', 'w-ssylka'); галка.type = 'button'; галка.setAttribute('role', 'checkbox'); галка.setAttribute('aria-checked', String(S.запомнить))
  const кв = элем('span', 'kv'); кв.style.cssText = 'display:inline-grid;place-items:center;width:18px;height:18px;margin-right:10px;vertical-align:middle;border-radius:var(--r-xs);border:var(--bw,1px) solid var(--line-hi);background:' + (S.запомнить ? 'var(--chrome)' : 'var(--glass)') + ';color:var(--on-chrome)'
  if (S.запомнить) кв.append(svg('m5 12 5 5 9-10', 12, 2.4))
  галка.append(кв, слово('choose.remember', { host: хост })); галка.style.textDecoration = 'none'; галка.onclick = () => { S.запомнить = !S.запомнить; нарисовать() }
  const поиск = элем('input', 'pole'); поиск.placeholder = слово('menu.search'); поиск.value = S.запрос; поиск.style.cssText = 'width:100%;margin-bottom:10px'
  поиск.addEventListener('input', () => { S.запрос = поиск.value; список() })
  const сп = элем('div', 'js-polosa'); сп.style.cssText = 'max-height:260px;overflow:auto;display:flex;flex-direction:column;gap:4px'
  function список() {
    сп.replaceChildren()
    const н = S.запрос.trim().toLowerCase()
    for (const p of S.профили.filter((p) => !н || p.name.toLowerCase().includes(н)).slice(0, 200)) {
      const b = элем('button', 'vybor'); b.type = 'button'; b.style.cssText = 'display:flex;align-items:center;gap:10px;justify-content:flex-start;text-align:left;width:100%;height:40px'
      const ава = элем('span', 'ava'); оформитьАву(ава, p.metka, урлАвы(S.avatarsUrl, p.avatar), 22)
      const имя = элем('span', '', p.name); имя.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
      b.append(ава, имя)
      b.onclick = async () => { await мост.ссылкаВыбрана(S.url, p.id, S.запомнить); О.закрытьСПлавно() }
      сп.append(b)
    }
    if (!сп.children.length) сп.append(элем('div', 'w-zametka', слово('common.nothing')))
  }
  const отмена = кнопка(слово('common.cancel'), () => О.закрытьСПлавно(), 'btn')
  const низ = элем('div', 'w-niz'); низ.append(отмена)
  const адрес = элем('div', 'w-nomer', хост); адрес.style.cssText += ';font-size:var(--fs-18);letter-spacing:0;word-break:break-all'
  т.append(элем('h1', 'w-zag', слово('choose.title')), элем('p', 'w-zachem', слово('choose.lead')), адрес, элем('div', 'w-zametka', S.url.slice(0, 200)), элем('div'), поиск, сп, галка, низ)
  список()
}

const О = оверлей({
  async запуск(с) {
    S.url = с.элемент || ''; S.запомнить = false; S.запрос = ''
    const р = await мост.профили(); S.профили = р.profiles; S.avatarsUrl = р.avatarsUrl
    await document.fonts.load('600 20px Unbounded')
    нарисовать()
  },
})
