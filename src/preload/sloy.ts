// Общая часть preload слоёв-оверлеев: страница играет выход по просьбе main и говорит «ушла» (main/sloy.ts). Выход — css-класс uhod на <html>
// (правило в tokens.css), длительность — токен --t / 1.5, то есть в полтора раза быстрее входа; с «уменьшить движение» токен 0 и выход мгновенный.
import { ipcRenderer } from 'electron'
import { КАНАЛ } from '../shared/ipc'

// Доклад «слой нарисован» для main (main/sloy.ts, Сторож): слой, который молчит 3 секунды, снимается из окна, потому что невидимый
// слой на всё окно ест мышь и клавиатуру и выглядит как зависший браузер. Оборачиваем обработчик состояния: он отработал без ошибки,
// за следующие мгновения страница не бросила исключение и в #app что-то есть — «готов»; иначе «сбой», и main снимает слой сразу.
// Проверяем таймером, а не кадром: в свёрнутом окне кадры не идут, и живая страница сошла бы за мёртвую.
let ошибкаСтраницы = ''
window.addEventListener('error', (e) => { ошибкаСтраницы = e.message || 'ошибка страницы' })
window.addEventListener('unhandledrejection', (e) => { ошибкаСтраницы = String((e.reason as { message?: string } | undefined)?.message ?? e.reason ?? 'отклонённое обещание') })
export function сДокладом<T>(cb: (s: T) => unknown): (s: T) => void {
  const сбой = (текст: string) => ipcRenderer.send(КАНАЛ.слойСбой, текст.slice(0, 300))
  return (s) => {
    ошибкаСтраницы = ''
    try { void Promise.resolve(cb(s)).catch((e: unknown) => сбой(String((e as Error)?.message ?? e))) } catch (e) { сбой(String((e as Error)?.message ?? e)); return }
    setTimeout(() => {
      if (ошибкаСтраницы) сбой(ошибкаСтраницы)
      else if (!document.getElementById('app')?.childElementCount) сбой('страница пуста')
      else ipcRenderer.send(КАНАЛ.слойГотов)
    }, 40)
  }
}

export function подключитьУходСлоя(): void {
  let таймер: ReturnType<typeof setTimeout> | undefined
  ipcRenderer.on(КАНАЛ.слойУйти, () => {
    document.documentElement.classList.add('uhod')
    const т = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--t')) || 0
    clearTimeout(таймер)
    таймер = setTimeout(() => ipcRenderer.send(КАНАЛ.слойУшёл), Math.round(т / 1.5) + 20)
  })
  ipcRenderer.on(КАНАЛ.слойВход, () => { clearTimeout(таймер); document.documentElement.classList.remove('uhod') })
}
