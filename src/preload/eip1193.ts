// Провайдер кошелька для страницы (EIP-1193 + EIP-6963). Уходит в ГЛАВНЫЙ мир страницы строкой, поэтому обязан
// быть самодостаточным: ни импортов, ни внешних переменных, только аргументы.
//
// ПОЧЕМУ ТАК, А НЕ РАСШИРЕНИЕМ. Расширения-кошельки в Electron не работают (доказано на голом Electron, см.
// main/extensions.ts). Здесь сайт получает тот же самый window.ethereum, но за ним стоит не локальный ключ, а
// кошелёк на телефоне через WalletConnect (main/koshelek.ts). Для сайта разницы нет — он видит обычный провайдер.
//
// СВЯЗЬ С МОСТОМ. Главный мир не имеет доступа к ipcRenderer, а preload живёт в отдельном мире. Общаемся событиями
// со СЛУЧАЙНЫМИ именами (тот же приём, что у подмены разрешений): имя знает только наша пара, и сайт не может ни
// подслушать ответ, ни подделать его отправителем. В detail кладём СТРОКИ: объекты между мирами не всегда
// переживают клонирование.

export function провайдерКошелька(мост: string, сеть: string, адрес: string): void {
  const w = window as unknown as Record<string, unknown>
  let номерЗапроса = 0
  const слушатели: Record<string, Array<(д: unknown) => void>> = {}
  let сейчасСеть = сеть
  let сейчасАдрес = адрес

  const спросить = (метод: string, парам: unknown[]): Promise<unknown> => new Promise((готово, мимо) => {
    const ид = 'r' + ++номерЗапроса + '-' + Math.random().toString(36).slice(2)
    const ответ = (e: Event): void => {
      window.removeEventListener(мост + ид, ответ as EventListener)
      let р: { итог?: unknown; ошибка?: { code: number; message: string } } = {}
      try { р = JSON.parse(String((e as CustomEvent).detail ?? '{}')) } catch { /* ответ не разобрался */ }
      if (р.ошибка) {
        const о = new Error(р.ошибка.message) as Error & { code?: number }
        о.code = р.ошибка.code
        мимо(о)
      } else готово(р.итог)
    }
    window.addEventListener(мост + ид, ответ as EventListener)
    window.dispatchEvent(new CustomEvent(мост + 'req', { detail: JSON.stringify({ ид, метод, парам }) }))
  })

  const провайдер = {
    isSilas: true,
    // Не притворяемся МетаМаском: сайты, которые делают MetaMask-специфичные вещи, сломались бы, а врать о том,
    // кто мы, в браузере приватности тем более нельзя.
    isMetaMask: false,
    get chainId() { return сейчасСеть },
    get networkVersion() { return String(parseInt(сейчасСеть.slice(2), 16)) },
    get selectedAddress() { return сейчасАдрес || null },
    async request(арг: { method: string; params?: unknown[] }): Promise<unknown> {
      const метод = String(арг?.method ?? '')
      const парам = Array.isArray(арг?.params) ? простыеПараметры(арг.params) : []
      const итог = await спросить(метод, парам)
      if (метод === 'eth_chainId' && typeof итог === 'string') сейчасСеть = итог
      if ((метод === 'eth_requestAccounts' || метод === 'eth_accounts') && Array.isArray(итог) && итог[0]) сейчасАдрес = String(итог[0])
      return итог
    },
    on(событие: string, cb: (д: unknown) => void) { (слушатели[событие] ??= []).push(cb); return провайдер },
    once(событие: string, cb: (д: unknown) => void) {
      const раз = (д: unknown): void => { провайдер.removeListener(событие, раз); cb(д) }
      return провайдер.on(событие, раз)
    },
    removeListener(событие: string, cb: (д: unknown) => void) {
      слушатели[событие] = (слушатели[событие] ?? []).filter((ф) => ф !== cb)
      return провайдер
    },
    removeAllListeners(событие?: string) { if (событие) delete слушатели[событие]; else for (const к of Object.keys(слушатели)) delete слушатели[к]; return провайдер },
    // Старьё, которым до сих пор пользуются готовые библиотеки
    enable() { return провайдер.request({ method: 'eth_requestAccounts' }) },
    send(а: unknown, б?: unknown) {
      if (typeof а === 'string') return провайдер.request({ method: а, params: (б as unknown[]) ?? [] })
      const з = а as { method: string; params?: unknown[] }
      if (typeof б === 'function') return провайдер.sendAsync(з, б as (о: unknown, р?: unknown) => void)
      return провайдер.request(з)
    },
    sendAsync(з: { method: string; params?: unknown[]; id?: unknown; jsonrpc?: string }, cb: (о: unknown, р?: unknown) => void) {
      провайдер.request(з).then(
        (итог) => cb(null, { id: з?.id, jsonrpc: '2.0', result: итог }),
        (о: Error & { code?: number }) => cb({ id: з?.id, jsonrpc: '2.0', error: { code: о.code ?? -32603, message: о.message } }),
      )
    },
  }
  // Параметры от сайта переносим как есть, но через JSON: функции и прокси между мирами не живут
  function простыеПараметры(п: unknown[]): unknown[] { try { return JSON.parse(JSON.stringify(п)) as unknown[] } catch { return [] } }

  const позвать = (событие: string, д: unknown): void => { for (const ф of слушатели[событие] ?? []) { try { ф(д) } catch { /* слушатель сайта упал — не наша беда */ } } }

  // Главное окно и все кадры: события от main приходят сюда одним каналом
  window.addEventListener(мост + 'event', (e: Event) => {
    let с: { имя?: string; данные?: unknown } = {}
    try { с = JSON.parse(String((e as CustomEvent).detail ?? '{}')) } catch { return }
    if (с.имя === 'chainChanged') { сейчасСеть = String(с.данные ?? сейчасСеть); позвать('chainChanged', сейчасСеть) }
    else if (с.имя === 'accountsChanged') { const а = Array.isArray(с.данные) ? с.данные : []; сейчасАдрес = String(а[0] ?? ''); позвать('accountsChanged', а) }
    else if (с.имя === 'disconnect') { сейчасАдрес = ''; позвать('accountsChanged', []); позвать('disconnect', {}) }
  })

  try {
    Object.defineProperty(w, 'ethereum', { value: провайдер, configurable: true, writable: true })
  } catch { w.ethereum = провайдер }

  // EIP-6963: современные сайты не трогают window.ethereum напрямую, а слушают объявление провайдеров и дают
  // человеку выбрать. Без этого в списке кошельков нас просто нет.
  const инфо = {
    uuid: (crypto as unknown as { randomUUID?: () => string }).randomUUID?.() ?? 'silas-' + Math.random().toString(36).slice(2),
    name: 'Silas Wallet',
    icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9IiMwYjBiMTEiLz48dGV4dCB4PSIzMiIgeT0iNDQiIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiBmb250LXNpemU9IjM2IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjZjJmMmY1IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5TPC90ZXh0Pjwvc3ZnPg==',
    rdns: 'com.silas.browser',
  }
  const объявить = (): void => { window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: инфо, provider: провайдер }) })) }
  window.addEventListener('eip6963:requestProvider', объявить)
  объявить()
}
