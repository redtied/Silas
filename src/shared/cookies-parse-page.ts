// Cookie parsing for the settings page (startpage without a bundler): built into dist/startpage/cookies.js, the global CookieParse
import { parseCookies, cookieDigest } from './cookies-parse'
;(globalThis as unknown as { CookieParseResult: unknown }).CookieParseResult = { parseCookies, cookieDigest }
