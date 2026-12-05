// The same dictionary for static pages of the startpage directory (no bundler): built into dist/startpage/i18n.js, the global word().
import { tr, UI_LANGUAGE, LANGUAGES } from './i18n'
;(globalThis as unknown as { tr: typeof tr }).tr = tr
// The language list is needed by the dropdown in settings (sections-app.js has no bundler, it takes it from here)
;(globalThis as unknown as { LANGUAGES: typeof LANGUAGES }).LANGUAGES = LANGUAGES

// Static markup (headings, button captions, <title>) cannot call word() itself, and setting every caption from JS
// would mean breeding a line of code per piece of markup. So a caption is marked with an attribute, and the pass below substitutes
// the translation. The script stands at the end of <body> before the others: by its run all the markup above is already parsed, and the code of the
// pages has not drawn anything yet and will not manage to show Russian text with an English interface.
//   data-t="key"       - textContent (good for <title> too)
//   data-t-html="key"  - innerHTML: only for strings of OUR dictionary with markup; we put no user data here
//   data-t-ph / data-t-title / data-t-aria — placeholder, title, aria-label
function fill(): void {
  const dd = document
  dd.documentElement.lang = UI_LANGUAGE()
  for (const [attr, how] of [
    ['data-t', (ee: Element, ss: string) => { ee.textContent = ss }],
    ['data-t-html', (ee: Element, ss: string) => { ee.innerHTML = ss }],
    ['data-t-ph', (ee: Element, ss: string) => ee.setAttribute('placeholder', ss)],
    ['data-t-title', (ee: Element, ss: string) => ee.setAttribute('title', ss)],
    ['data-t-aria', (ee: Element, ss: string) => ee.setAttribute('aria-label', ss)],
  ] as const) {
    for (const ee of dd.querySelectorAll(`[${attr}]`)) how(ee, tr(ee.getAttribute(attr) || ''))
  }
}
fill()
