export function scriptletSource(scripts: string[]): string {
  const body = scripts.map((script) => `try { (function (scriptletGlobals) { ${script}\n})(scriptletGlobals); } catch (error) { console.error('[blocker] scriptlet failed', error.message) }`).join('\n')
  return `(function () { const scriptletGlobals = {};\n${body}\n})();`
}
