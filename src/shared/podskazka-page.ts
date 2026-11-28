// Подсказки для статических страниц каталога startpage: собирается в dist/startpage/podskazka.js и включается сама
import { включитьПодсказки } from './podskazka'
import { ВЫСОТА_РЯДА_ТАБОВ, ШИРИНА_КНОПОК_ОКНА } from './tokens'

// Страницы-оверлеи (настройки, панель профиля, менеджер, выбор профиля, экран входа) лежат на ВСЁ окно, а значит,
// их правый верхний угол накрыт кнопками окна, которые рисует система. Подсказка туда уехать не должна — объявляем
// это место запретным (подробности в podskazka.ts). Панели (ai/ext/chat) начинаются ниже шапки, их это не касается,
// поэтому зону им не ставим: иначе запрет пришёлся бы на их собственный угол.
const НА_ВСЁ_ОКНО = ['settings.html', 'profile.html', 'manager.html', 'choose.html', 'welcome.html']
function зона(): void {
  if (!НА_ВСЁ_ОКНО.some((и) => location.pathname.endsWith('/' + и))) return
  document.documentElement.dataset.tipZapret = `${Math.max(0, innerWidth - ШИРИНА_КНОПОК_ОКНА)},0,${ШИРИНА_КНОПОК_ОКНА},${ВЫСОТА_РЯДА_ТАБОВ}`
}
function пуск(): void { зона(); addEventListener('resize', зона); включитьПодсказки() }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', пуск); else пуск()
