// Вход плашки поиска по странице — свой, мелкий (как menu.ts и ctx.ts).
import './tokens.css'
import { mount } from 'svelte'
import { включитьПодсказки } from '../shared/podskazka'
import Find from './Find.svelte'

mount(Find, { target: document.getElementById('app')! })
включитьПодсказки() // своя подсказка при наведении вместо системной
