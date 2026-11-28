// Разбор куки для страницы настроек (startpage без бандлера): собирается в dist/startpage/kuki.js, глобальный КукиРазбор
import { разобратьКуки, сводкаКук } from './cookies-parse'
;(globalThis as unknown as { КукиРазбор: unknown }).КукиРазбор = { разобратьКуки, сводкаКук }
