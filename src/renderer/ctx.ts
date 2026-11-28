// Вход слоя контекстного меню страницы — свой, мелкий (как menu.ts).
import './tokens.css'
import { mount } from 'svelte'
import '../shared/polzunok' // наш ползунок в списке профилей подменю
import Ctx from './Ctx.svelte'

mount(Ctx, { target: document.getElementById('app')! })
