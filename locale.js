'use strict';
// Preserve the current section when switching to the other complete language page.
const languageLink=document.querySelector('[data-language-switch]')
function syncLanguageLink(){
 if(languageLink)languageLink.setAttribute('href',languageLink.dataset.languageSwitch+location.hash)
}
syncLanguageLink()
window.addEventListener('hashchange',syncLanguageLink)