import './tokens.css'
import { mount } from 'svelte'
import { enableTips } from '../shared/tooltip'
import { TAB_ROW_HEIGHT, WINDOW_BUTTONS_WIDTH } from '../shared/tokens'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })
// The window buttons (minimize/maximize/close) are drawn by the system over our page in the top right corner. The tooltip is
// our div inside the page, it will never lie above them, and in the header it slid exactly under them. We declare this place
// forbidden, and the tooltip avoids it (shared/tooltip.ts).
document.documentElement.dataset.tipForbidden = `${Math.max(0, innerWidth - WINDOW_BUTTONS_WIDTH)},0,${WINDOW_BUTTONS_WIDTH},${TAB_ROW_HEIGHT}`
addEventListener('resize', () => {
  document.documentElement.dataset.tipForbidden = `${Math.max(0, innerWidth - WINDOW_BUTTONS_WIDTH)},0,${WINDOW_BUTTONS_WIDTH},${TAB_ROW_HEIGHT}`
})
enableTips() // our own tooltip on hover instead of the system one
