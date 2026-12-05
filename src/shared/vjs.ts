// Safe insertion of data into a JS code string for executeJavaScript.
// JSON.stringify leaves the characters U+2028 and U+2029 as is, and in JS source they break a string literal with a syntax
// error. A page title or selected text with such a character would break the insertion. We escape both explicitly.
// We build the characters from codes and do not write them in the file: a U+2028 literal in source itself turns into a line break.
const LS = String.fromCharCode(0x2028), AS = String.fromCharCode(0x2029)
const BS = String.fromCharCode(0x5c) // backslash
export function toJs(value: unknown): string {
  return JSON.stringify(value).split(LS).join(BS + 'u2028').split(AS).join(BS + 'u2029')
}
