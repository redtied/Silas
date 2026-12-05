// The entry of the link address plate: its own, small (like dl.ts).
import './tokens.css'
import { mount } from 'svelte'
import Plate from './Plate.svelte'

mount(Plate, { target: document.getElementById('app')! })
