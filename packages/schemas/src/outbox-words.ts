import type { UiLanguage } from './identity.js'

/**
 * The opening line of the message a person writes when they send Outbox
 * messages back to the agent with a note (docs/standards/clients-outbox.md →
 * "Sending back"). The server writes it into the conversation the request came
 * from, so it is worded here in every UI language rather than in the admin's
 * catalogue; the note follows it as the person typed it.
 */
const czechMessages = (count: number): string =>
  count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 10 || count % 100 >= 20) ? 'zprávy' : 'zpráv'

const LEADS: Record<UiLanguage, (count: number, title: string) => string> = {
  'en-GB': (count, title) => `Sent back from the Outbox: ${count === 1 ? 'one message' : `${count} messages`} for “${title}”.`,
  'en-US': (count, title) => `Sent back from the Outbox: ${count === 1 ? 'one message' : `${count} messages`} for “${title}.”`,
  cs: (count, title) => `Vráceno ze sekce K odeslání: ${count === 1 ? 'jedna zpráva' : `${count} ${czechMessages(count)}`} pro „${title}“.`,
  de: (count, title) => `Aus dem Postausgang zurückgeschickt: ${count === 1 ? 'eine Nachricht' : `${count} Nachrichten`} für „${title}“.`,
  es: (count, title) => `${count === 1 ? 'Devuelto' : 'Devueltos'} desde la bandeja de salida: ${count === 1 ? 'un mensaje' : `${count} mensajes`} para «${title}».`,
  fr: (count, title) => `${count === 1 ? 'Renvoyé' : 'Renvoyés'} depuis la boîte d’envoi : ${count === 1 ? 'un message' : `${count} messages`} pour « ${title} ».`,
  it: (count, title) => `${count === 1 ? 'Rimandato' : 'Rimandati'} dalla posta in uscita: ${count === 1 ? 'un messaggio' : `${count} messaggi`} per «${title}».`,
}

export const outboxSendBackContent = (language: UiLanguage, count: number, title: string, note: string): string =>
  `${LEADS[language](count, title)}\n\n${note}`
