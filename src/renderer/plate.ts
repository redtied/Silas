// Вход плашки адреса ссылки — свой, мелкий (как dl.ts).
import './tokens.css'
import { mount } from 'svelte'
import Plate from './Plate.svelte'

mount(Plate, { target: document.getElementById('app')! })
