/**
 * A notification to the owner in Telegram about an arrived payment: so as not to look into the database by hand. If the token or chat is not set, it is silent.
 * The message has neither the account hash nor the order id: only the amount, coin and term. A Telegram failure breaks nothing.
 */
import type { Env } from './coins'

export async function notify(env: Env, text: string): Promise<void> {
  const token = env.TG_BOT_TOKEN?.trim(), chat = env.TG_CHAT_ID?.trim()
  if (!token || !chat) return
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: text, disable_web_page_preview: true }) })
  } catch { console.log('· Telegram did not answer, the notification was not sent') } // we do not write the address with the token to the log
}
