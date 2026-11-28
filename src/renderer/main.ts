import './tokens.css'
import { mount } from 'svelte'
import { включитьПодсказки } from '../shared/podskazka'
import { ВЫСОТА_РЯДА_ТАБОВ, ШИРИНА_КНОПОК_ОКНА } from '../shared/tokens'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })
// Кнопки окна (свернуть/развернуть/закрыть) рисует система поверх нашей страницы в правом верхнем углу. Подсказка —
// наш div внутри страницы, выше них она не ляжет никогда, и в шапке она уезжала ровно под них. Объявляем это место
// запретным, подсказка его обойдёт (shared/podskazka.ts).
document.documentElement.dataset.tipZapret = `${Math.max(0, innerWidth - ШИРИНА_КНОПОК_ОКНА)},0,${ШИРИНА_КНОПОК_ОКНА},${ВЫСОТА_РЯДА_ТАБОВ}`
addEventListener('resize', () => {
  document.documentElement.dataset.tipZapret = `${Math.max(0, innerWidth - ШИРИНА_КНОПОК_ОКНА)},0,${ШИРИНА_КНОПОК_ОКНА},${ВЫСОТА_РЯДА_ТАБОВ}`
})
включитьПодсказки() // своя подсказка при наведении вместо системной
