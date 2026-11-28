// Вход страницы меню профиля — свой, мелкий: App.svelte шапки сюда не тащим.
import './tokens.css'
import { mount } from 'svelte'
import { включитьПодсказки } from '../shared/podskazka'
import Menu from './Menu.svelte'
import '../shared/polzunok' // наш ползунок прокрутки: класс js-polosa на списке профилей

mount(Menu, { target: document.getElementById('app')! })
включитьПодсказки() // своя подсказка при наведении вместо системной
