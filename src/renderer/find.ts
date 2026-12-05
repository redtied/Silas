// The entry of the find-in-page plate: its own, small (like menu.ts and ctx.ts).
import './tokens.css'
import { mount } from 'svelte'
import { enableTips } from '../shared/tooltip'
import Find from './Find.svelte'

mount(Find, { target: document.getElementById('app')! })
enableTips() // our own tooltip on hover instead of the system one
