// Вход панели загрузок — свой, мелкий (как menu.ts).
import './tokens.css'
import { mount } from 'svelte'
import { включитьПодсказки } from '../shared/podskazka'
import '../shared/polzunok' // наш ползунок прокрутки списка
import Dl from './Dl.svelte'

mount(Dl, { target: document.getElementById('app')! })
включитьПодсказки() // своя подсказка при наведении вместо системной
