// The entry of the page context menu layer: its own, small (like menu.ts).
import './tokens.css'
import { mount } from 'svelte'
import '../shared/scrollbar' // our scrollbar in the submenu's profile list
import Ctx from './Ctx.svelte'

mount(Ctx, { target: document.getElementById('app')! })
