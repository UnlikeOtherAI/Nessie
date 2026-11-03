import type { UiLanguage } from './identity.js'
import type { OutreachChannel, OutreachPurpose, OutreachSkipped } from './outreach.js'

/**
 * The fixed words outreach writes outside the admin's catalogue: the approval
 * card, which the worker posts and the admin's review dialog renders from the
 * same function, and the opt-out line a marketing text ends with, which goes
 * to a customer. `{{name}}` placeholders are filled by the code that uses them.
 */
export type OutreachCardWords = {
  title: string
  channel: string
  channels: Record<OutreachChannel, string>
  purpose: string
  purposes: Record<OutreachPurpose, string>
  recipients: string
  /** Where the recipients are not counted yet: an agent proposed it with nobody live to read them as. */
  audienceOnSend: string
  schedule: string
  now: string
  /** The closed row over the reasons people are not getting it: "Not sent ({{count}})". */
  notSent: string
  skipped: Record<keyof OutreachSkipped, string>
  /** A language's row: "{{language}} ({{count}})". */
  languageRow: string
  subject: string
  message: string
  noSample: string
  moreLanguages: string
  cost: string
  segments: string
  credits: string
  pricedWhenSent: string
  free: string
  translations: string
  translationsValue: string
  send: string
  cancel: string
}

const en: OutreachCardWords = {
  title: 'Send {{name}}?',
  channel: 'Channel',
  channels: { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' },
  purpose: 'Purpose',
  purposes: { marketing: 'Marketing', service: 'Service' },
  recipients: 'Recipients',
  audienceOnSend: 'Worked out from your access when you press Send',
  schedule: 'Sends',
  now: 'As soon as you press Send',
  notSent: 'Not sent ({{count}})',
  skipped: { declined: 'Declined marketing', duplicate: 'Duplicates', missingField: 'Missing a field value',
    noAddress: 'No number or address', noApprovedTemplate: 'No approved WhatsApp template',
    notConfirmed: 'Consent not confirmed', optedOut: 'Opted out', restricted: 'Not readable by you',
    suppressed: 'Unsubscribed or bounced', tooRecent: 'Messaged in the last 24 hours' },
  languageRow: '{{language}} ({{count}})',
  subject: 'Subject',
  message: 'Message',
  noSample: 'Nobody in this language has every field filled.',
  moreLanguages: '{{count}} more languages, {{recipients}} recipients.',
  cost: 'Estimated cost',
  segments: '{{segments}} SMS segments',
  credits: '{{credits}} {{currency}}',
  pricedWhenSent: 'priced as each text is sent',
  free: 'No charge',
  translations: 'Translations',
  translationsValue: '{{count}}, charged to the team’s AI credits',
  send: 'Send',
  cancel: 'Cancel',
}

export const OUTREACH_CARD_WORDS: Record<UiLanguage, OutreachCardWords> = {
  'en-GB': en,
  'en-US': en,
  cs: {
    title: 'Odeslat {{name}}?',
    channel: 'Kanál',
    channels: { email: 'E-mail', sms: 'SMS', whatsapp: 'WhatsApp' },
    purpose: 'Účel',
    purposes: { marketing: 'Marketing', service: 'Servisní zpráva' },
    recipients: 'Příjemci',
    audienceOnSend: 'Určí se podle vašeho přístupu po stisknutí Odeslat',
    schedule: 'Odeslání',
    now: 'Hned po stisknutí Odeslat',
    notSent: 'Neodešle se ({{count}})',
    skipped: { declined: 'Odmítli marketing', duplicate: 'Duplicity', missingField: 'Chybí hodnota pole',
      noAddress: 'Bez čísla nebo adresy', noApprovedTemplate: 'Bez schválené šablony WhatsApp',
      notConfirmed: 'Souhlas nepotvrzen', optedOut: 'Odhlášeni', restricted: 'Nemáte k nim přístup',
      suppressed: 'Odhlášeni z e-mailů nebo nedoručitelní', tooRecent: 'Zpráva za posledních 24 hodin' },
    languageRow: '{{language}} ({{count}})',
    subject: 'Předmět',
    message: 'Zpráva',
    noSample: 'Nikdo v tomto jazyce nemá vyplněná všechna pole.',
    moreLanguages: 'Další jazyky: {{count}}, příjemci: {{recipients}}.',
    cost: 'Odhad ceny',
    segments: 'Segmenty SMS: {{segments}}',
    credits: '{{credits}} {{currency}}',
    pricedWhenSent: 'cena se určí při odeslání každé zprávy',
    free: 'Zdarma',
    translations: 'Překlady',
    translationsValue: '{{count}}, hradí se z AI kreditů týmu',
    send: 'Odeslat',
    cancel: 'Zrušit',
  },
  de: {
    title: '{{name}} senden?',
    channel: 'Kanal',
    channels: { email: 'E-Mail', sms: 'SMS', whatsapp: 'WhatsApp' },
    purpose: 'Zweck',
    purposes: { marketing: 'Marketing', service: 'Service' },
    recipients: 'Empfänger',
    audienceOnSend: 'Wird beim Senden mit Ihrem Zugriff ermittelt',
    schedule: 'Versand',
    now: 'Sobald Sie auf Senden klicken',
    notSent: 'Nicht gesendet ({{count}})',
    skipped: { declined: 'Marketing abgelehnt', duplicate: 'Duplikate', missingField: 'Feldwert fehlt',
      noAddress: 'Keine Nummer oder Adresse', noApprovedTemplate: 'Keine genehmigte WhatsApp-Vorlage',
      notConfirmed: 'Einwilligung nicht bestätigt', optedOut: 'Abgemeldet', restricted: 'Für Sie nicht sichtbar',
      suppressed: 'Abgemeldet oder unzustellbar', tooRecent: 'In den letzten 24 Stunden angeschrieben' },
    languageRow: '{{language}} ({{count}})',
    subject: 'Betreff',
    message: 'Nachricht',
    noSample: 'Niemand in dieser Sprache hat alle Felder ausgefüllt.',
    moreLanguages: '{{count}} weitere Sprachen, {{recipients}} Empfänger.',
    cost: 'Geschätzte Kosten',
    segments: '{{segments}} SMS-Segmente',
    credits: '{{credits}} {{currency}}',
    pricedWhenSent: 'Preis wird beim Senden jeder Nachricht berechnet',
    free: 'Kostenlos',
    translations: 'Übersetzungen',
    translationsValue: '{{count}}, abgerechnet über die KI-Guthaben des Teams',
    send: 'Senden',
    cancel: 'Abbrechen',
  },
  fr: {
    title: 'Envoyer {{name}} ?',
    channel: 'Canal',
    channels: { email: 'E-mail', sms: 'SMS', whatsapp: 'WhatsApp' },
    purpose: 'Objet',
    purposes: { marketing: 'Marketing', service: 'Service' },
    recipients: 'Destinataires',
    audienceOnSend: 'Déterminés selon votre accès quand vous appuyez sur Envoyer',
    schedule: 'Envoi',
    now: 'Dès que vous appuyez sur Envoyer',
    notSent: 'Non envoyé ({{count}})',
    skipped: { declined: 'Marketing refusé', duplicate: 'Doublons', missingField: 'Valeur de champ manquante',
      noAddress: 'Sans numéro ni adresse', noApprovedTemplate: 'Aucun modèle WhatsApp approuvé',
      notConfirmed: 'Consentement non confirmé', optedOut: 'Désinscrits', restricted: 'Non visibles pour vous',
      suppressed: 'Désabonnés ou adresses invalides', tooRecent: 'Contactés dans les dernières 24 heures' },
    languageRow: '{{language}} ({{count}})',
    subject: 'Objet',
    message: 'Message',
    noSample: 'Personne dans cette langue n’a tous les champs remplis.',
    moreLanguages: '{{count}} autres langues, {{recipients}} destinataires.',
    cost: 'Coût estimé',
    segments: '{{segments}} segments SMS',
    credits: '{{credits}} {{currency}}',
    pricedWhenSent: 'prix calculé à l’envoi de chaque message',
    free: 'Gratuit',
    translations: 'Traductions',
    translationsValue: '{{count}}, facturées sur les crédits IA de l’équipe',
    send: 'Envoyer',
    cancel: 'Annuler',
  },
  it: {
    title: 'Inviare {{name}}?',
    channel: 'Canale',
    channels: { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' },
    purpose: 'Scopo',
    purposes: { marketing: 'Marketing', service: 'Servizio' },
    recipients: 'Destinatari',
    audienceOnSend: 'Calcolati in base al tuo accesso quando premi Invia',
    schedule: 'Invio',
    now: 'Appena premi Invia',
    notSent: 'Non inviati ({{count}})',
    skipped: { declined: 'Hanno rifiutato il marketing', duplicate: 'Duplicati',
      missingField: 'Manca il valore di un campo', noAddress: 'Senza numero o indirizzo',
      noApprovedTemplate: 'Nessun modello WhatsApp approvato', notConfirmed: 'Consenso non confermato',
      optedOut: 'Disiscritti', restricted: 'Non visibili per te', suppressed: 'Disiscritti o non recapitabili',
      tooRecent: 'Contattati nelle ultime 24 ore' },
    languageRow: '{{language}} ({{count}})',
    subject: 'Oggetto',
    message: 'Messaggio',
    noSample: 'Nessuno in questa lingua ha tutti i campi compilati.',
    moreLanguages: 'Altre {{count}} lingue, {{recipients}} destinatari.',
    cost: 'Costo stimato',
    segments: '{{segments}} segmenti SMS',
    credits: '{{credits}} {{currency}}',
    pricedWhenSent: 'prezzo calcolato all’invio di ogni messaggio',
    free: 'Gratuito',
    translations: 'Traduzioni',
    translationsValue: '{{count}}, addebitate sui crediti IA del team',
    send: 'Invia',
    cancel: 'Annulla',
  },
  es: {
    title: '¿Enviar {{name}}?',
    channel: 'Canal',
    channels: { email: 'Correo', sms: 'SMS', whatsapp: 'WhatsApp' },
    purpose: 'Finalidad',
    purposes: { marketing: 'Marketing', service: 'Servicio' },
    recipients: 'Destinatarios',
    audienceOnSend: 'Se calculan según tu acceso al pulsar Enviar',
    schedule: 'Envío',
    now: 'En cuanto pulses Enviar',
    notSent: 'No se envía ({{count}})',
    skipped: { declined: 'Rechazaron el marketing', duplicate: 'Duplicados', missingField: 'Falta el valor de un campo',
      noAddress: 'Sin número ni dirección', noApprovedTemplate: 'Sin plantilla de WhatsApp aprobada',
      notConfirmed: 'Consentimiento sin confirmar', optedOut: 'Dados de baja', restricted: 'No visibles para ti',
      suppressed: 'Dados de baja o rebotados', tooRecent: 'Contactados en las últimas 24 horas' },
    languageRow: '{{language}} ({{count}})',
    subject: 'Asunto',
    message: 'Mensaje',
    noSample: 'Nadie en este idioma tiene todos los campos completos.',
    moreLanguages: '{{count}} idiomas más, {{recipients}} destinatarios.',
    cost: 'Coste estimado',
    segments: '{{segments}} segmentos SMS',
    credits: '{{credits}} {{currency}}',
    pricedWhenSent: 'el precio se calcula al enviar cada mensaje',
    free: 'Gratis',
    translations: 'Traducciones',
    translationsValue: '{{count}}, con cargo a los créditos de IA del equipo',
    send: 'Enviar',
    cancel: 'Cancelar',
  },
}

/**
 * Nessie's opt-out line, by base language, for a team that wrote none of its
 * own. STOP is the keyword the provider honours in every language.
 */
export const OUTREACH_SMS_OPT_OUT_DEFAULTS: Readonly<Record<string, string>> = {
  cs: 'Odhlášení: odpovězte STOP',
  de: 'Abmelden: mit STOP antworten',
  en: 'Reply STOP to opt out',
  es: 'Responde STOP para darte de baja',
  fr: 'Répondez STOP pour vous désabonner',
  it: 'Rispondi STOP per non ricevere più messaggi',
}

/** The line a marketing text in `language` ends with: the team's own, else Nessie's, else English. */
export const outreachOptOutLine = (teamLines: Readonly<Record<string, string>>, language: string): string => {
  const base = language.split('-')[0]!.toLowerCase()
  return teamLines[language] ?? teamLines[base] ?? OUTREACH_SMS_OPT_OUT_DEFAULTS[base]
    ?? teamLines.en ?? OUTREACH_SMS_OPT_OUT_DEFAULTS.en!
}

export const fillOutreachWords = (template: string, values: Readonly<Record<string, string | number>>): string =>
  template.replace(/\{\{(\w+)\}\}/gu, (match, key: string) => key in values ? String(values[key]) : match)
