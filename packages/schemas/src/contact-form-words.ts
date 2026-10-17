import type { UiLanguage } from './identity.js'

/**
 * The fixed words of a contact form, in the form's language: what the snippet
 * and the hosted page say around the team's own title and labels, what a
 * submit answers, the default labels of a new form's fields, the marketing
 * confirmation email, the email that tells the team, and the hosted pages.
 * Like a signup form's words they are shown to the world by code with no
 * session and no catalogue, so the renderer, the embed script, the worker and
 * the public routes all read this one table. `{{team}}` is the team's name,
 * `{{email}}` the address, `{{name}}` the person's name, `{{title}}` the
 * form's title.
 */
export type ContactFormWords = {
  /** The default label of the submit button. */
  button: string
  /** The default labels of a new form's fields. */
  defaults: {
    consent: string
    email: string
    firstName: string
    lastName: string
    message: string
    phone: string
  }
  errors: {
    challenge: string
    email: string
    failed: string
    notAccepting: string
    required: string
    tooLong: string
    tooMany: string
  }
  indicatesRequired: string
  /** The hosted page for a marketing link that names nobody or lapsed. */
  invalidPage: { lead: string; title: string }
  /** The marketing confirmation email, sent only when the box was ticked. */
  marketingEmail: {
    because: string
    button: string
    lead: string
    notYou: string
    preview: string
    subject: string
  }
  /** The hosted page after the marketing link is pressed. */
  marketingConfirmedPage: { lead: string; title: string }
  notAcceptingPage: { lead: string }
  /** The email that tells the team; a reply goes to the person who wrote. */
  notifyEmail: {
    /** Over the answers. */
    lead: string
    /** Under the answers: what replying does. */
    reply: string
    subject: string
    /** Shown when the person ticked the marketing box. */
    ticked: string
  }
  /** The hosted page after a plain submit. */
  sentPage: { lead: string; title: string }
  /** What the embedded form says after a submit, when the form has no words of its own. */
  thanks: string
  /** The default title of a new form. */
  title: string
}

const ENGLISH: ContactFormWords = {
  button: 'Send',
  defaults: {
    consent: 'Send me news and offers by email. I can unsubscribe at any time.',
    email: 'Email address',
    firstName: 'First name',
    lastName: 'Last name',
    message: 'Message',
    phone: 'Phone',
  },
  errors: {
    challenge: 'Please complete the check above the button and try again.',
    email: 'Please enter a valid email address.',
    failed: 'Your message could not be sent. Please try again in a moment.',
    notAccepting: 'This form is not taking messages right now.',
    required: 'This field is required.',
    tooLong: 'This is too long.',
    tooMany: 'Too many messages from this address for now. Please try again later.',
  },
  indicatesRequired: 'indicates required',
  invalidPage: {
    lead: 'This link has expired or was already used. You can still write to {{team}} through their form.',
    title: 'Link no longer valid',
  },
  marketingEmail: {
    because: 'You got this email because someone asked {{team}} to send news and offers to {{email}}.',
    button: 'Yes, send me news',
    lead: 'Thanks for writing to {{team}}. You also asked for their news and offers by email. Please confirm that by pressing the button.',
    notYou: 'If that was not you, ignore this email. Nothing will be sent.',
    preview: 'Confirm that you want news and offers from {{team}}.',
    subject: 'Confirm your email for news from {{team}}',
  },
  marketingConfirmedPage: {
    lead: '{{email}} will get news and offers from {{team}}. Every email has a link to stop them.',
    title: 'Confirmed',
  },
  notAcceptingPage: { lead: 'This form is not taking messages right now.' },
  notifyEmail: {
    lead: '{{name}} wrote through "{{title}}".',
    reply: 'Reply to this email to answer {{name}}.',
    subject: '{{title}}: a message from {{name}}',
    ticked: 'They also asked for news and offers. A confirmation email is on its way to them.',
  },
  sentPage: {
    lead: 'Thanks for writing to {{team}}. They will reply to {{email}}.',
    title: 'Message sent',
  },
  thanks: 'Thanks! Your message has been sent.',
  title: 'Get in touch',
}

const CZECH: ContactFormWords = {
  button: 'Odeslat',
  defaults: {
    consent: 'Posílejte mi e-mailem novinky a nabídky. Odhlásit se mohu kdykoli.',
    email: 'E-mailová adresa',
    firstName: 'Jméno',
    lastName: 'Příjmení',
    message: 'Zpráva',
    phone: 'Telefon',
  },
  errors: {
    challenge: 'Dokončete prosím kontrolu nad tlačítkem a zkuste to znovu.',
    email: 'Zadejte prosím platnou e-mailovou adresu.',
    failed: 'Vaši zprávu se nepodařilo odeslat. Zkuste to prosím za chvíli znovu.',
    notAccepting: 'Tento formulář teď zprávy nepřijímá.',
    required: 'Toto pole je povinné.',
    tooLong: 'Tento text je příliš dlouhý.',
    tooMany: 'Z této adresy teď přišlo příliš mnoho zpráv. Zkuste to prosím později.',
  },
  indicatesRequired: 'označuje povinné pole',
  invalidPage: {
    lead: 'Platnost tohoto odkazu vypršela, nebo už byl použit. Přes formulář {{team}} můžete napsat i nadále.',
    title: 'Odkaz už neplatí',
  },
  marketingEmail: {
    because: 'Tento e-mail dostáváte, protože někdo chtěl na adresu {{email}} dostávat novinky a nabídky od {{team}}.',
    button: 'Ano, posílejte mi novinky',
    lead: 'Děkujeme za vaši zprávu pro {{team}}. Zároveň jste požádali o zasílání novinek a nabídek e-mailem. Potvrďte to prosím tlačítkem níže.',
    notYou: 'Pokud jste to nebyli vy, tento e-mail prostě ignorujte. Nic dalšího vám nepošleme.',
    preview: 'Potvrďte, že chcete dostávat novinky a nabídky od {{team}}.',
    subject: 'Potvrďte svůj e-mail pro novinky od {{team}}',
  },
  marketingConfirmedPage: {
    lead: 'Na adresu {{email}} budou chodit novinky a nabídky od {{team}}. V každém e-mailu najdete odkaz pro odhlášení.',
    title: 'Potvrzeno',
  },
  notAcceptingPage: { lead: 'Tento formulář teď zprávy nepřijímá.' },
  notifyEmail: {
    lead: '{{name}} posílá zprávu přes formulář „{{title}}“.',
    reply: 'Když na tento e-mail odpovíte, odpověď dostane {{name}}.',
    subject: '{{title}}: nová zpráva – {{name}}',
    ticked: 'Zároveň žádá o novinky a nabídky. Potvrzovací e-mail je už na cestě.',
  },
  sentPage: {
    lead: 'Děkujeme za vaši zprávu pro {{team}}. Odpověď přijde na {{email}}.',
    title: 'Zpráva odeslána',
  },
  thanks: 'Děkujeme! Vaše zpráva byla odeslána.',
  title: 'Napište nám',
}

const GERMAN: ContactFormWords = {
  button: 'Senden',
  defaults: {
    consent: 'Senden Sie mir Neuigkeiten und Angebote per E-Mail. Ich kann mich jederzeit abmelden.',
    email: 'E-Mail-Adresse',
    firstName: 'Vorname',
    lastName: 'Nachname',
    message: 'Nachricht',
    phone: 'Telefon',
  },
  errors: {
    challenge: 'Bitte schließen Sie die Prüfung über der Schaltfläche ab und versuchen Sie es erneut.',
    email: 'Bitte geben Sie eine gültige E-Mail-Adresse ein.',
    failed: 'Ihre Nachricht konnte nicht gesendet werden. Bitte versuchen Sie es gleich noch einmal.',
    notAccepting: 'Dieses Formular nimmt gerade keine Nachrichten an.',
    required: 'Dieses Feld ist erforderlich.',
    tooLong: 'Das ist zu lang.',
    tooMany: 'Zu viele Nachrichten von dieser Adresse. Bitte versuchen Sie es später noch einmal.',
  },
  indicatesRequired: 'Pflichtfeld',
  invalidPage: {
    lead: 'Dieser Link ist abgelaufen oder wurde bereits verwendet. Über das Formular können Sie {{team}} trotzdem schreiben.',
    title: 'Link nicht mehr gültig',
  },
  marketingEmail: {
    because: 'Sie erhalten diese E-Mail, weil jemand {{team}} gebeten hat, Neuigkeiten und Angebote an {{email}} zu senden.',
    button: 'Ja, Neuigkeiten erhalten',
    lead: 'Danke für Ihre Nachricht an {{team}}. Sie haben außerdem um Neuigkeiten und Angebote per E-Mail gebeten. Bitte bestätigen Sie das mit der Schaltfläche unten.',
    notYou: 'Wenn Sie das nicht waren, ignorieren Sie diese E-Mail einfach. Es wird nichts gesendet.',
    preview: 'Bestätigen Sie, dass Sie Neuigkeiten und Angebote von {{team}} erhalten möchten.',
    subject: 'Bitte bestätigen Sie Ihre E-Mail-Adresse für Neuigkeiten von {{team}}',
  },
  marketingConfirmedPage: {
    lead: '{{email}} erhält Neuigkeiten und Angebote von {{team}}. Jede E-Mail enthält einen Abmeldelink.',
    title: 'Bestätigt',
  },
  notAcceptingPage: { lead: 'Dieses Formular nimmt gerade keine Nachrichten an.' },
  notifyEmail: {
    lead: '{{name}} hat über „{{title}}“ geschrieben.',
    reply: 'Antworten Sie auf diese E-Mail, um {{name}} zu antworten.',
    subject: '{{title}}: eine Nachricht von {{name}}',
    ticked: 'Die Person hat außerdem um Neuigkeiten und Angebote gebeten. Eine Bestätigungs-E-Mail ist zu ihr unterwegs.',
  },
  sentPage: {
    lead: 'Danke für Ihre Nachricht an {{team}}. Die Antwort kommt an {{email}}.',
    title: 'Nachricht gesendet',
  },
  thanks: 'Danke! Ihre Nachricht wurde gesendet.',
  title: 'Schreiben Sie uns',
}

const SPANISH: ContactFormWords = {
  button: 'Enviar',
  defaults: {
    consent: 'Envíame novedades y ofertas por correo. Puedo darme de baja en cualquier momento.',
    email: 'Correo electrónico',
    firstName: 'Nombre',
    lastName: 'Apellidos',
    message: 'Mensaje',
    phone: 'Teléfono',
  },
  errors: {
    challenge: 'Completa la comprobación que hay sobre el botón e inténtalo de nuevo.',
    email: 'Introduce una dirección de correo válida.',
    failed: 'No se pudo enviar tu mensaje. Inténtalo de nuevo en un momento.',
    notAccepting: 'Este formulario no admite mensajes ahora mismo.',
    required: 'Este campo es obligatorio.',
    tooLong: 'Es demasiado largo.',
    tooMany: 'Demasiados mensajes desde esta dirección por ahora. Inténtalo de nuevo más tarde.',
  },
  indicatesRequired: 'indica un campo obligatorio',
  invalidPage: {
    lead: 'Este enlace ha caducado o ya se usó. Aun así, puedes escribir a {{team}} a través de su formulario.',
    title: 'El enlace ya no es válido',
  },
  marketingEmail: {
    because: 'Recibes este correo porque alguien pidió a {{team}} que enviara novedades y ofertas a {{email}}.',
    button: 'Sí, envíame novedades',
    lead: 'Gracias por escribir a {{team}}. También has pedido recibir sus novedades y ofertas por correo. Confírmalo con el botón de abajo.',
    notYou: 'Si no fuiste tú, simplemente ignora este correo. No se enviará nada.',
    preview: 'Confirma que quieres recibir novedades y ofertas de {{team}}.',
    subject: 'Confirma tu correo para recibir novedades de {{team}}',
  },
  marketingConfirmedPage: {
    lead: '{{email}} recibirá novedades y ofertas de {{team}}. Cada correo incluye un enlace para darse de baja.',
    title: 'Confirmado',
  },
  notAcceptingPage: { lead: 'Este formulario no admite mensajes ahora mismo.' },
  notifyEmail: {
    lead: '{{name}} ha escrito a través de «{{title}}».',
    reply: 'Responde a este correo para contestar a {{name}}.',
    subject: '{{title}}: un mensaje de {{name}}',
    ticked: 'También ha pedido recibir novedades y ofertas. Ya va de camino un correo de confirmación.',
  },
  sentPage: {
    lead: 'Gracias por escribir a {{team}}. Te responderán en {{email}}.',
    title: 'Mensaje enviado',
  },
  thanks: '¡Gracias! Tu mensaje se ha enviado.',
  title: 'Escríbenos',
}

const FRENCH: ContactFormWords = {
  button: 'Envoyer',
  defaults: {
    consent: 'Envoyez-moi des actualités et des offres par e-mail. Je peux me désinscrire à tout moment.',
    email: 'Adresse e-mail',
    firstName: 'Prénom',
    lastName: 'Nom',
    message: 'Message',
    phone: 'Téléphone',
  },
  errors: {
    challenge: 'Veuillez terminer la vérification au-dessus du bouton, puis réessayer.',
    email: 'Veuillez saisir une adresse e-mail valide.',
    failed: 'Votre message n’a pas pu être envoyé. Veuillez réessayer dans un instant.',
    notAccepting: 'Ce formulaire n’accepte pas de messages pour le moment.',
    required: 'Ce champ est obligatoire.',
    tooLong: 'Ce texte est trop long.',
    tooMany: 'Trop de messages depuis cette adresse pour le moment. Réessayez plus tard.',
  },
  indicatesRequired: 'champ obligatoire',
  invalidPage: {
    lead: 'Ce lien a expiré ou a déjà été utilisé. Vous pouvez toujours écrire à {{team}} via son formulaire.',
    title: 'Lien expiré',
  },
  marketingEmail: {
    because: 'Vous recevez cet e-mail parce que quelqu’un a demandé à {{team}} d’envoyer des actualités et des offres à {{email}}.',
    button: 'Oui, envoyez-moi les actualités',
    lead: 'Merci d’avoir écrit à {{team}}. Vous avez aussi demandé à recevoir ses actualités et ses offres par e-mail. Merci de le confirmer avec le bouton ci-dessous.',
    notYou: 'Si ce n’était pas vous, ignorez simplement cet e-mail. Rien ne sera envoyé.',
    preview: 'Confirmez que vous souhaitez recevoir les actualités et les offres de {{team}}.',
    subject: 'Confirmez votre e-mail pour recevoir les actualités de {{team}}',
  },
  marketingConfirmedPage: {
    lead: '{{email}} recevra les actualités et les offres de {{team}}. Chaque e-mail contient un lien de désinscription.',
    title: 'Confirmé',
  },
  notAcceptingPage: { lead: 'Ce formulaire n’accepte pas de messages pour le moment.' },
  notifyEmail: {
    lead: '{{name}} a écrit via « {{title}} ».',
    reply: 'Répondez à cet e-mail pour répondre à {{name}}.',
    subject: '{{title}} : un message de {{name}}',
    ticked: 'La personne a aussi demandé à recevoir les actualités et les offres. Un e-mail de confirmation est en route.',
  },
  sentPage: {
    lead: 'Merci d’avoir écrit à {{team}}. La réponse arrivera à {{email}}.',
    title: 'Message envoyé',
  },
  thanks: 'Merci ! Votre message a été envoyé.',
  title: 'Contactez-nous',
}

const ITALIAN: ContactFormWords = {
  button: 'Invia',
  defaults: {
    consent: 'Inviami novità e offerte via e-mail. Posso annullare l’iscrizione in qualsiasi momento.',
    email: 'Indirizzo e-mail',
    firstName: 'Nome',
    lastName: 'Cognome',
    message: 'Messaggio',
    phone: 'Telefono',
  },
  errors: {
    challenge: 'Completa la verifica sopra il pulsante e riprova.',
    email: 'Inserisci un indirizzo e-mail valido.',
    failed: 'Non è stato possibile inviare il tuo messaggio. Riprova tra un momento.',
    notAccepting: 'Questo modulo al momento non accetta messaggi.',
    required: 'Questo campo è obbligatorio.',
    tooLong: 'Il testo è troppo lungo.',
    tooMany: 'Troppi messaggi da questo indirizzo per ora. Riprova più tardi.',
  },
  indicatesRequired: 'campo obbligatorio',
  invalidPage: {
    lead: 'Questo link è scaduto o è già stato usato. Puoi comunque scrivere a {{team}} tramite il suo modulo.',
    title: 'Link non più valido',
  },
  marketingEmail: {
    because: 'Ricevi questa e-mail perché qualcuno ha chiesto a {{team}} di inviare novità e offerte a {{email}}.',
    button: 'Sì, inviami le novità',
    lead: 'Grazie per aver scritto a {{team}}. Hai anche chiesto di ricevere le sue novità e offerte via e-mail. Conferma con il pulsante qui sotto.',
    notYou: 'Se non sei stato tu, ignora semplicemente questa e-mail. Non verrà inviato nulla.',
    preview: 'Conferma che vuoi ricevere novità e offerte da {{team}}.',
    subject: 'Conferma la tua e-mail per le novità di {{team}}',
  },
  marketingConfirmedPage: {
    lead: '{{email}} riceverà novità e offerte da {{team}}. Ogni e-mail contiene un link per annullare l’iscrizione.',
    title: 'Confermato',
  },
  notAcceptingPage: { lead: 'Questo modulo al momento non accetta messaggi.' },
  notifyEmail: {
    lead: '{{name}} ha scritto tramite «{{title}}».',
    reply: 'Rispondi a questa e-mail per rispondere a {{name}}.',
    subject: '{{title}}: un messaggio da {{name}}',
    ticked: 'Ha anche chiesto di ricevere novità e offerte. Un’e-mail di conferma è in arrivo.',
  },
  sentPage: {
    lead: 'Grazie per aver scritto a {{team}}. La risposta arriverà a {{email}}.',
    title: 'Messaggio inviato',
  },
  thanks: 'Grazie! Il tuo messaggio è stato inviato.',
  title: 'Contattaci',
}

/** Every language; US English uses the British words, as a full, separate copy. */
export const CONTACT_FORM_WORDS: Record<UiLanguage, ContactFormWords> = {
  cs: CZECH,
  de: GERMAN,
  'en-GB': ENGLISH,
  'en-US': structuredClone(ENGLISH),
  es: SPANISH,
  fr: FRENCH,
  it: ITALIAN,
}

/** One phrase with its placeholders filled; an unknown placeholder is left as written. */
export const fillContactFormWords = (text: string, values: Record<string, string>): string =>
  text.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => values[key] ?? whole)
