// The entry of the profile menu page: its own, small: we do not drag the header's App.svelte in here.
import './tokens.css'
import { mount } from 'svelte'
import { enableTips } from '../shared/tooltip'
import Menu from './Menu.svelte'
import '../shared/scrollbar' // our scrollbar: the class js-scrollbar on the profile list

mount(Menu, { target: document.getElementById('app')! })
enableTips() // our own tooltip on hover instead of the system one
