import type { WebsiteChatLanguage } from '@nessie/schemas'

/*
 * The widget's own words, one table per language. The team's words — the
 * label, the title and the consent sentence — come from the config. The
 * welcome may arrive translated to the visitor's primary browser language.
 * `en-GB` is the source; the test in
 * test/words.test.ts holds every language to the same keys and refuses a
 * sentence copied between two languages.
 */

export type WordsLanguage = Exclude<WebsiteChatLanguage, 'auto'>

export const WORDS_LANGUAGES: readonly WordsLanguage[] = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']

export type Words = {
  placeholder: string
  send: string
  newLine: string
  startChatting: string
  closeChat: string
  name: string
  email: string
  optional: string
  readThem: string
  statusAgent: string
  /**
   * Shown under the header whenever an agent is answering. Fixed: no team
   * setting changes or hides it, because a visitor is owed the fact that
   * they are talking to an AI and that a person can step in.
   */
  aiDisclosure: string
  statusPeople: string
  statusPerson: string
  statusLeaveMessage: string
  poweredBy: string
  sendFailed: string
  retry: string
  closed: string
  startNew: string
  replyByEmail: string
  handedOver: string
  /** `{name}` is the person's first name. */
  joined: string
  typing: string
  newMessage: string
  nameRequired: string
  emailRequired: string
  emailInvalid: string
  consentRequired: string
  /** The team rewrote the agreement sentence after the page loaded; the widget shows the new one, unticked. */
  consentChanged: string
}

export const WORDS: Record<WordsLanguage, Words> = {
  'en-GB': {
    placeholder: 'Write a message…',
    send: 'Send',
    newLine: 'New line',
    startChatting: 'Start chatting',
    closeChat: 'Close chat',
    name: 'Name',
    email: 'Email',
    optional: 'optional',
    readThem: 'Read them',
    statusAgent: 'Answers right away',
    aiDisclosure: "You're chatting with an AI assistant. A person from the team can take over.",
    statusPeople: 'Usually replies within a few minutes',
    statusPerson: 'A person will continue here',
    statusLeaveMessage: "Leave a message and we'll get back to you",
    poweredBy: 'Powered by Nessie',
    sendFailed: "Couldn't send",
    retry: 'Retry',
    closed: 'This conversation was closed.',
    startNew: 'Start a new conversation',
    replyByEmail: "We'll reply by email.",
    handedOver: 'Handed over to the team',
    joined: '{name} joined',
    typing: 'Typing…',
    newMessage: 'New message',
    nameRequired: 'Please tell us your name.',
    emailRequired: 'Please give us your email address.',
    emailInvalid: "That email address doesn't look right.",
    consentRequired: 'Please agree to the terms before sending.',
    consentChanged: 'The terms have changed. Please read them and agree again.',
  },
  'en-US': {
    placeholder: 'Write a message…',
    send: 'Send',
    newLine: 'New line',
    startChatting: 'Start chatting',
    closeChat: 'Close chat',
    name: 'Name',
    email: 'Email',
    optional: 'optional',
    readThem: 'Read them',
    statusAgent: 'Answers right away',
    aiDisclosure: "You're talking with an AI assistant. A team member can take over.",
    statusPeople: 'Usually replies in a few minutes',
    statusPerson: 'A team member will continue here',
    statusLeaveMessage: "Leave a message and we'll follow up with you",
    poweredBy: 'Powered by Nessie',
    sendFailed: "Couldn't send",
    retry: 'Retry',
    closed: 'This conversation has been closed.',
    startNew: 'Start another conversation',
    replyByEmail: "We'll get back to you by email.",
    handedOver: 'Handed off to the team',
    joined: '{name} joined',
    typing: 'Typing…',
    newMessage: 'New message',
    nameRequired: 'Please enter your name.',
    emailRequired: 'Please enter your email address.',
    emailInvalid: "That email address isn't valid.",
    consentRequired: 'Please accept the terms before sending.',
    consentChanged: 'The terms were updated. Please review them and accept again.',
  },
  cs: {
    placeholder: 'Napište zprávu…',
    send: 'Odeslat',
    newLine: 'Nový řádek',
    startChatting: 'Začít chat',
    closeChat: 'Zavřít chat',
    name: 'Jméno',
    email: 'E-mail',
    optional: 'nepovinné',
    readThem: 'Přečíst',
    statusAgent: 'Odpovídá okamžitě',
    aiDisclosure: 'Píšete si s AI asistentem. Konverzaci může převzít člověk z týmu.',
    statusPeople: 'Obvykle odpovídáme do několika minut',
    statusPerson: 'Dál bude pokračovat člověk',
    statusLeaveMessage: 'Zanechte nám zprávu a ozveme se vám',
    poweredBy: 'Běží na Nessie',
    sendFailed: 'Nepodařilo se odeslat',
    retry: 'Zkusit znovu',
    closed: 'Tato konverzace byla uzavřena.',
    startNew: 'Začít novou konverzaci',
    replyByEmail: 'Odpovíme vám e-mailem.',
    handedOver: 'Předáno týmu',
    joined: '{name} je teď s vámi',
    typing: 'Píše…',
    newMessage: 'Nová zpráva',
    nameRequired: 'Napište nám prosím své jméno.',
    emailRequired: 'Zadejte prosím svou e-mailovou adresu.',
    emailInvalid: 'Tahle e-mailová adresa nevypadá správně.',
    consentRequired: 'Před odesláním prosím odsouhlaste podmínky.',
    consentChanged: 'Podmínky se změnily. Přečtěte si je prosím a odsouhlaste znovu.',
  },
  de: {
    placeholder: 'Nachricht schreiben…',
    send: 'Senden',
    newLine: 'Neue Zeile',
    startChatting: 'Chat starten',
    closeChat: 'Chat schließen',
    name: 'Name',
    email: 'E-Mail',
    optional: 'optional',
    readThem: 'Lesen',
    statusAgent: 'Antwortet sofort',
    aiDisclosure: 'Sie schreiben mit einem KI-Assistenten. Eine Person aus dem Team kann übernehmen.',
    statusPeople: 'Antwortet meist innerhalb weniger Minuten',
    statusPerson: 'Eine Person macht hier weiter',
    statusLeaveMessage: 'Hinterlassen Sie eine Nachricht, wir melden uns',
    poweredBy: 'Bereitgestellt von Nessie',
    sendFailed: 'Senden fehlgeschlagen',
    retry: 'Erneut versuchen',
    closed: 'Diese Unterhaltung wurde beendet.',
    startNew: 'Neue Unterhaltung beginnen',
    replyByEmail: 'Wir antworten per E-Mail.',
    handedOver: 'An das Team übergeben',
    joined: '{name} ist jetzt dabei',
    typing: 'Schreibt…',
    newMessage: 'Neue Nachricht',
    nameRequired: 'Bitte geben Sie Ihren Namen an.',
    emailRequired: 'Bitte geben Sie Ihre E-Mail-Adresse an.',
    emailInvalid: 'Diese E-Mail-Adresse sieht nicht richtig aus.',
    consentRequired: 'Bitte stimmen Sie vor dem Senden den Bedingungen zu.',
    consentChanged: 'Die Bedingungen haben sich geändert. Bitte lesen Sie sie und stimmen Sie erneut zu.',
  },
  fr: {
    placeholder: 'Écrivez un message…',
    send: 'Envoyer',
    newLine: 'Nouvelle ligne',
    startChatting: 'Commencer la discussion',
    closeChat: 'Fermer le chat',
    name: 'Nom',
    email: 'E-mail',
    optional: 'facultatif',
    readThem: 'Les lire',
    statusAgent: 'Répond immédiatement',
    aiDisclosure: "Vous échangez avec un assistant IA. Une personne de l'équipe peut prendre le relais.",
    statusPeople: 'Répond généralement en quelques minutes',
    statusPerson: 'Une personne prend le relais ici',
    statusLeaveMessage: 'Laissez un message, nous vous répondrons',
    poweredBy: 'Propulsé par Nessie',
    sendFailed: "Échec de l'envoi",
    retry: 'Réessayer',
    closed: 'Cette conversation a été fermée.',
    startNew: 'Démarrer une nouvelle conversation',
    replyByEmail: 'Nous vous répondrons par e-mail.',
    handedOver: "Transmis à l'équipe",
    joined: '{name} a rejoint la conversation',
    typing: "En train d'écrire…",
    newMessage: 'Nouveau message',
    nameRequired: 'Veuillez indiquer votre nom.',
    emailRequired: 'Veuillez indiquer votre adresse e-mail.',
    emailInvalid: 'Cette adresse e-mail ne semble pas valide.',
    consentRequired: "Veuillez accepter les conditions avant d'envoyer.",
    consentChanged: 'Les conditions ont changé. Veuillez les relire et les accepter à nouveau.',
  },
  it: {
    placeholder: 'Scrivi un messaggio…',
    send: 'Invia',
    newLine: 'Nuova riga',
    startChatting: 'Inizia a chattare',
    closeChat: 'Chiudi la chat',
    name: 'Nome',
    email: 'E-mail',
    optional: 'facoltativo',
    readThem: 'Leggili',
    statusAgent: 'Risponde subito',
    aiDisclosure: 'Stai chattando con un assistente IA. Una persona del team può subentrare.',
    statusPeople: 'Di solito risponde entro pochi minuti',
    statusPerson: 'Una persona continuerà da qui',
    statusLeaveMessage: 'Lascia un messaggio e ti ricontatteremo',
    poweredBy: 'Realizzato con Nessie',
    sendFailed: 'Invio non riuscito',
    retry: 'Riprova',
    closed: 'Questa conversazione è stata chiusa.',
    startNew: 'Inizia una nuova conversazione',
    replyByEmail: 'Ti risponderemo via e-mail.',
    handedOver: 'Passato al team',
    joined: '{name} è qui con te',
    typing: 'Sta scrivendo…',
    newMessage: 'Nuovo messaggio',
    nameRequired: 'Indica il tuo nome, per favore.',
    emailRequired: 'Indica il tuo indirizzo e-mail, per favore.',
    emailInvalid: 'Questo indirizzo e-mail non sembra corretto.',
    consentRequired: 'Accetta le condizioni prima di inviare.',
    consentChanged: 'Le condizioni sono cambiate. Leggile e accettale di nuovo.',
  },
  es: {
    placeholder: 'Escribe un mensaje…',
    send: 'Enviar',
    newLine: 'Nueva línea',
    startChatting: 'Empezar a chatear',
    closeChat: 'Cerrar el chat',
    name: 'Nombre',
    email: 'Correo electrónico',
    optional: 'opcional',
    readThem: 'Leerlos',
    statusAgent: 'Responde al instante',
    aiDisclosure: 'Estás hablando con un asistente de IA. Una persona del equipo puede tomar el relevo.',
    statusPeople: 'Suele responder en unos minutos',
    statusPerson: 'Una persona seguirá por aquí',
    statusLeaveMessage: 'Déjanos un mensaje y te responderemos',
    poweredBy: 'Con tecnología de Nessie',
    sendFailed: 'No se pudo enviar',
    retry: 'Reintentar',
    closed: 'Esta conversación se ha cerrado.',
    startNew: 'Iniciar una nueva conversación',
    replyByEmail: 'Te responderemos por correo electrónico.',
    handedOver: 'Transferido al equipo',
    joined: '{name} se ha unido al chat',
    typing: 'Escribiendo…',
    newMessage: 'Nuevo mensaje',
    nameRequired: 'Dinos tu nombre, por favor.',
    emailRequired: 'Indica tu correo electrónico, por favor.',
    emailInvalid: 'Ese correo electrónico no parece válido.',
    consentRequired: 'Acepta las condiciones antes de enviar.',
    consentChanged: 'Las condiciones han cambiado. Léelas y acéptalas de nuevo.',
  },
}

/**
 * Picks the table: `appearance.language` when it names one, else the mount
 * option (the admin's preview passes its own language), else the browser's
 * list, else `en-GB`. A browser tag matches exactly first, then by its
 * primary subtag; any other English is `en-GB`.
 */
export const pickLanguage = (
  appearance: WebsiteChatLanguage,
  override: string | undefined,
  browser: readonly string[],
): WordsLanguage => {
  if (appearance !== 'auto') return appearance
  for (const tag of override ? [override, ...browser] : browser) {
    const match = matchLanguage(tag)
    if (match) return match
  }
  return 'en-GB'
}

const matchLanguage = (tag: string): WordsLanguage | null => {
  const lower = tag.trim().toLowerCase()
  const exact = WORDS_LANGUAGES.find((language) => language.toLowerCase() === lower)
  if (exact) return exact
  const primary = lower.split('-')[0]
  if (primary === 'en') return 'en-GB'
  return WORDS_LANGUAGES.find((language) => language === primary) ?? null
}
