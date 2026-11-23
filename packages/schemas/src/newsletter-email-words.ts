import type { UiLanguage } from './identity.js'
import { NEWSLETTER_SOCIAL_NAMES, type NewsletterSocialNetwork } from './newsletter-email-vocabulary.js'

/**
 * The words an email carries that nobody typed, in the sender's language: the
 * fixed footer, and what a Social block calls the team's own website and
 * address (docs/standards/newsletter.md → "The email").
 */

/** The footer's words, in the sender's language. `{{team}}` is the team's name. */
export type NewsletterFooterWords = { because: string; unsubscribe: string; unsubscribeAll: string }

export const NEWSLETTER_FOOTER_WORDS: Record<UiLanguage, NewsletterFooterWords> = {
  cs: {
    because: 'Tento e-mail dostáváte, protože jste v seznamu odběratelů {{team}}.',
    unsubscribe: 'Odhlásit se z tohoto seznamu',
    unsubscribeAll: 'Odhlásit všechny newslettery od {{team}}',
  },
  de: {
    because: 'Sie erhalten diese E-Mail, weil Sie auf einer Verteilerliste von {{team}} stehen.',
    unsubscribe: 'Von dieser Liste abmelden',
    unsubscribeAll: 'Alle Newsletter von {{team}} abbestellen',
  },
  'en-GB': {
    because: 'You are getting this because you are on a mailing list of {{team}}.',
    unsubscribe: 'Unsubscribe from this list',
    unsubscribeAll: 'Unsubscribe from every newsletter from {{team}}',
  },
  'en-US': {
    because: 'You are getting this because you are on a mailing list of {{team}}.',
    unsubscribe: 'Unsubscribe from this list',
    unsubscribeAll: 'Unsubscribe from every newsletter from {{team}}',
  },
  es: {
    because: 'Recibes este correo porque estás en una lista de correo de {{team}}.',
    unsubscribe: 'Darse de baja de esta lista',
    unsubscribeAll: 'Darse de baja de todos los boletines de {{team}}',
  },
  fr: {
    because: 'Vous recevez cet e-mail parce que vous figurez sur une liste de diffusion de {{team}}.',
    unsubscribe: 'Se désabonner de cette liste',
    unsubscribeAll: 'Se désabonner de toutes les newsletters de {{team}}',
  },
  it: {
    because: 'Ricevi questa email perché sei in una lista di distribuzione di {{team}}.',
    unsubscribe: 'Annulla l’iscrizione a questa lista',
    unsubscribeAll: 'Annulla l’iscrizione a tutte le newsletter di {{team}}',
  },
}

/**
 * The footer of an email an agent sent to the people who switched its emails
 * on (docs/standards/agent-email-subscribers.md): why the reader gets it and
 * the one way to stop it. `{{agent}}` is the agent's name.
 */
export type NewsletterSubscriberFooterWords = { because: string; stop: string }

export const NEWSLETTER_SUBSCRIBER_FOOTER_WORDS: Record<UiLanguage, NewsletterSubscriberFooterWords> = {
  cs: {
    because: 'Tento e-mail dostáváte, protože jste si v Nessie zapnuli e-maily od {{agent}}.',
    stop: 'Vypnout e-maily od {{agent}}',
  },
  de: {
    because: 'Sie erhalten diese E-Mail, weil Sie in Nessie die E-Mails von {{agent}} eingeschaltet haben.',
    stop: 'E-Mails von {{agent}} ausschalten',
  },
  'en-GB': {
    because: 'You are getting this because you switched on emails from {{agent}} in Nessie.',
    stop: 'Stop emails from {{agent}}',
  },
  'en-US': {
    because: 'You are getting this because you switched on emails from {{agent}} in Nessie.',
    stop: 'Stop emails from {{agent}}',
  },
  es: {
    because: 'Recibes este correo porque activaste los correos de {{agent}} en Nessie.',
    stop: 'Dejar de recibir correos de {{agent}}',
  },
  fr: {
    because: 'Vous recevez cet e-mail parce que vous avez activé les e-mails de {{agent}} dans Nessie.',
    stop: 'Ne plus recevoir les e-mails de {{agent}}',
  },
  it: {
    because: 'Ricevi questa email perché hai attivato le email di {{agent}} in Nessie.',
    stop: 'Non ricevere più le email di {{agent}}',
  },
}

/** A subscriber email's footer, the agent's name written in. */
export const newsletterSubscriberFooterWordsFor = (
  language: UiLanguage, agentName: string,
): NewsletterSubscriberFooterWords => {
  const words = NEWSLETTER_SUBSCRIBER_FOOTER_WORDS[language]
  const named = (text: string) => text.replaceAll('{{agent}}', agentName)
  return { because: named(words.because), stop: named(words.stop) }
}

/**
 * What an icon is called where it cannot be seen: a network's own name, or the
 * sender's word for a website or an address.
 */
export const NEWSLETTER_SOCIAL_WORDS: Record<UiLanguage, { email: string; website: string }> = {
  cs: { email: 'E-mail', website: 'Web' },
  de: { email: 'E-Mail', website: 'Website' },
  'en-GB': { email: 'Email', website: 'Website' },
  'en-US': { email: 'Email', website: 'Website' },
  es: { email: 'Correo electrónico', website: 'Sitio web' },
  fr: { email: 'E-mail', website: 'Site web' },
  it: { email: 'Email', website: 'Sito web' },
}

export const newsletterSocialName = (network: NewsletterSocialNetwork, language: UiLanguage): string =>
  (network === 'email' || network === 'website' ? NEWSLETTER_SOCIAL_WORDS[language][network] : NEWSLETTER_SOCIAL_NAMES[network])

/** The footer's words for one team, its name written in. */
export const newsletterFooterWordsFor = (language: UiLanguage, teamName: string): NewsletterFooterWords => {
  const words = NEWSLETTER_FOOTER_WORDS[language]
  const named = (text: string) => text.replaceAll('{{team}}', teamName)
  return {
    because: named(words.because), unsubscribe: named(words.unsubscribe), unsubscribeAll: named(words.unsubscribeAll),
  }
}
