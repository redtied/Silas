// The entry of the downloads panel: its own, small (like menu.ts).
import './tokens.css'
import { mount } from 'svelte'
import { enableTips } from '../shared/tooltip'
import '../shared/scrollbar' // our list scrollbar
import Dl from './Dl.svelte'

mount(Dl, { target: document.getElementById('app')! })
enableTips() // our own tooltip on hover instead of the system one
