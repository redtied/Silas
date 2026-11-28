/**
 * Уведомление хозяину в Telegram о пришедшей оплате — чтобы не смотреть в базу руками. Не задан токен или чат — молчит.
 * В сообщении нет ни хэша аккаунта, ни идентификатора заявки: только сумма, монета и срок. Отказ Telegram ничего не ломает.
 */
import type { Env } from './monety'

export async function notify(env: Env, текст: string): Promise<void> {
  const токен = env.TG_BOT_TOKEN?.trim(), чат = env.TG_CHAT_ID?.trim()
  if (!токен || !чат) return
  try {
    await fetch(`https://api.telegram.org/bot${токен}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: чат, text: текст, disable_web_page_preview: true }) })
  } catch { console.log('· Telegram не ответил, уведомление не ушло') } // адрес с токеном в лог не пишем
}
