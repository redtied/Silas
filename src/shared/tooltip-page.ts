// Tooltips for static pages of the startpage directory: built into dist/startpage/tooltip.js and enabled by itself
import { enableTips } from './tooltip'
import { TAB_ROW_HEIGHT, WINDOW_BUTTONS_WIDTH } from './tokens'

// Overlay pages (settings, profile panel, manager, profile choice, sign-in screen) lie over the WHOLE window, which means
// their top right corner is covered by the window buttons drawn by the system. A tooltip must not go there: we declare
// this place forbidden (details in tooltip.ts). The panels (ai/ext/chat) start below the header, so this does not concern them,
// so we set no zone for them: otherwise the ban would fall on their own corner.
const WHOLE_WINDOW = ['settings.html', 'profile.html', 'manager.html', 'choose.html', 'welcome.html']
function zone(): void {
  if (!WHOLE_WINDOW.some((ii) => location.pathname.endsWith('/' + ii))) return
  document.documentElement.dataset.tipForbidden = `${Math.max(0, innerWidth - WINDOW_BUTTONS_WIDTH)},0,${WINDOW_BUTTONS_WIDTH},${TAB_ROW_HEIGHT}`
}
function launch2(): void { zone(); addEventListener('resize', zone); enableTips() }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', launch2); else launch2()
