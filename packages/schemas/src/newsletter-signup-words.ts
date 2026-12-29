import type { UiLanguage } from './identity.js'

/**
 * The fixed words of a signup form, in the form's language: what the snippet
 * and the hosted page say around the team's own title and labels, what a
 * submit answers, what the confirmation email says, and what its landing
 * pages say. They are not translated by the admin's catalogue because they
 * are shown to the world — on a site, in an inbox — by code with no session
 * and no catalogue: the renderer, the embed script, the worker and the public
 * routes all read this one table. `{{team}}` is the team's name, `{{email}}`
 * the address, `{{title}}` the form's title.
 */
export type NewsletterSignupWords = {
  /** After a submit on the embed or the hosted page, when the form has no words of its own. */
  almostFinished: string
  /** A submit for an address that is already on the list. */
  alreadySubscribed: string
  /** The default label of the submit button, which a form may change. */
  button: string
  /** The confirmation email. */
  email: {
    /** The one line in a mail app's preview. */
    preview: string
    /** Why they got it, under the button. */
    because: string
    button: string
    /** Over the button: who signed up, with what, for what. */
    lead: string
    /** A person who did not sign up. */
    notYou: string
    subject: string
  }
  /** The default label of the email field, which a form may change. */
  emailLabel: string
  /** The hosted page when the link is pressed. */
  confirmedPage: { lead: string; title: string }
  /** What the embed script says under a field. */
  errors: {
    /** The managed challenge or the proof of work was missing or refused. */
    challenge: string
    email: string
    failed: string
    notAccepting: string
    required: string
    /** Too many submits for one address for now. */
    tooMany: string
  }
  indicatesRequired: string
  /** The hosted page for a link that names nobody or expired. */
  invalidPage: { lead: string; title: string }
  /** The hosted page for a form that takes no signups right now. */
  notAcceptingPage: { lead: string }
  /** The hosted page after a plain submit. */
  sentPage: { lead: string; title: string; withoutAddress: string }
  /** The default title of a new form, which a form may change. */
  title: string
}

export const NEWSLETTER_SIGNUP_WORDS: Record<UiLanguage, NewsletterSignupWords> = {
  cs: {
    almostFinished: 'Skoro hotovo. Poslali jsme vám e-mail – potvrďte prosím svou adresu kliknutím na odkaz v něm.',
    alreadySubscribed: 'Tato adresa už je přihlášená.',
    button: 'Přihlásit se',
    confirmedPage: {
      lead: 'Odběr pro adresu {{email}} je potvrzený. V každém e-mailu najdete odkaz pro odhlášení.',
      title: 'Přihlášení potvrzeno',
    },
    email: {
      because: 'Tento jediný e-mail dostáváte, protože někdo zadal adresu {{email}} do formuláře {{title}}. Dokud ji nepotvrdíte, nic dalšího nepošleme.',
      button: 'Ano, přihlásit mě',
      lead: 'Někdo – doufáme, že vy – se přihlásil k odběru od {{team}} s adresou {{email}}. Potvrďte to prosím tlačítkem níže.',
      notYou: 'Pokud jste se nepřihlásili, tento e-mail prostě ignorujte.',
      preview: 'Jedno kliknutí a jste přihlášeni.',
      subject: 'Potvrďte přihlášení k odběru od {{team}}',
    },
    emailLabel: 'E-mailová adresa',
    errors: {
      challenge: 'Dokončete prosím kontrolu nad tlačítkem a zkuste to znovu.',
      email: 'Zadejte prosím platnou e-mailovou adresu.',
      failed: 'Něco se nepovedlo. Zkuste to prosím znovu.',
      notAccepting: 'Tento formulář teď přihlášky nepřijímá.',
      required: 'Toto pole je povinné.',
      tooMany: 'Příliš mnoho pokusů pro tuto adresu. Zkuste to prosím za pár minut.',
    },
    indicatesRequired: 'označuje povinné pole',
    invalidPage: {
      lead: 'Tento odkaz už není platný. Pokud se chcete přihlásit, vyplňte prosím formulář znovu.',
      title: 'Odkaz už neplatí',
    },
    notAcceptingPage: { lead: 'Tento formulář teď přihlášky nepřijímá.' },
    sentPage: {
      lead: 'Poslali jsme e-mail na {{email}}. Potvrďte prosím svou adresu kliknutím na odkaz v něm; teprve pak budete přihlášeni.',
      title: 'Skoro hotovo',
      withoutAddress: 'Odběr potvrďte kliknutím na odkaz v potvrzovacím e-mailu.',
    },
    title: 'Odebírejte naše novinky',
  },
  de: {
    almostFinished: 'Fast fertig. Wir haben Ihnen eine E-Mail geschickt – bitte bestätigen Sie Ihre Adresse über den Link darin.',
    alreadySubscribed: 'Diese Adresse ist bereits angemeldet.',
    button: 'Anmelden',
    confirmedPage: {
      lead: 'Sie haben den Newsletter für {{email}} abonniert. Jede E-Mail enthält einen Abmeldelink.',
      title: 'Anmeldung bestätigt',
    },
    email: {
      because: 'Sie erhalten diese eine E-Mail, weil jemand {{email}} in das Formular {{title}} eingetragen hat. Ohne Ihre Bestätigung schicken wir nichts weiter.',
      button: 'Ja, anmelden',
      lead: 'Jemand – hoffentlich Sie – hat sich mit {{email}} für Neuigkeiten von {{team}} angemeldet. Bitte bestätigen Sie das mit der Schaltfläche unten.',
      notYou: 'Wenn Sie sich nicht angemeldet haben, ignorieren Sie diese E-Mail einfach.',
      preview: 'Ein Klick, und Sie sind angemeldet.',
      subject: 'Bitte bestätigen Sie Ihre Anmeldung bei {{team}}',
    },
    emailLabel: 'E-Mail-Adresse',
    errors: {
      challenge: 'Bitte schließen Sie die Prüfung über der Schaltfläche ab und versuchen Sie es erneut.',
      email: 'Bitte geben Sie eine gültige E-Mail-Adresse ein.',
      failed: 'Etwas ist schiefgegangen. Bitte versuchen Sie es noch einmal.',
      notAccepting: 'Dieses Formular nimmt gerade keine Anmeldungen an.',
      required: 'Dieses Feld ist erforderlich.',
      tooMany: 'Zu viele Versuche für diese Adresse. Bitte versuchen Sie es in ein paar Minuten noch einmal.',
    },
    indicatesRequired: 'Pflichtfeld',
    invalidPage: {
      lead: 'Dieser Link ist nicht mehr gültig. Wenn Sie sich anmelden möchten, füllen Sie das Formular bitte noch einmal aus.',
      title: 'Link nicht mehr gültig',
    },
    notAcceptingPage: { lead: 'Dieses Formular nimmt gerade keine Anmeldungen an.' },
    sentPage: {
      lead: 'Wir haben eine E-Mail an {{email}} geschickt. Bitte bestätigen Sie Ihre Adresse über den Link darin; erst dann sind Sie angemeldet.',
      title: 'Fast fertig',
      withoutAddress: 'Bestätigen Sie Ihr Abonnement über den Link in der Bestätigungs-E-Mail.',
    },
    title: 'Neuigkeiten abonnieren',
  },
  'en-GB': {
    almostFinished: 'Almost finished. We have sent you an email – please confirm your address by pressing the link in it.',
    alreadySubscribed: 'This address is already subscribed.',
    button: 'Subscribe',
    confirmedPage: {
      lead: 'You’re subscribed with {{email}}. Every email includes an unsubscribe link.',
      title: 'Subscription confirmed',
    },
    email: {
      because: 'You are getting this one email because somebody entered {{email}} into the form {{title}}. Nothing more is sent unless you confirm.',
      button: 'Yes, subscribe me',
      lead: 'Somebody – we hope you – signed up for news from {{team}} with {{email}}. Please confirm with the button below.',
      notYou: 'If you did not sign up, simply ignore this email.',
      preview: 'One press and you are subscribed.',
      subject: 'Please confirm your subscription to {{team}}',
    },
    emailLabel: 'Email address',
    errors: {
      challenge: 'Please complete the check above the button and try again.',
      email: 'Please enter a valid email address.',
      failed: 'Something went wrong. Please try again.',
      notAccepting: 'This form is not taking signups right now.',
      required: 'This field is required.',
      tooMany: 'Too many attempts for this address. Please try again in a few minutes.',
    },
    indicatesRequired: 'indicates required',
    invalidPage: {
      lead: 'This link is no longer valid. If you would like to subscribe, please fill in the form again.',
      title: 'Link no longer valid',
    },
    notAcceptingPage: { lead: 'This form is not taking signups right now.' },
    sentPage: {
      lead: 'We have sent an email to {{email}}. Please confirm your address by pressing the link in it; you are subscribed only then.',
      title: 'Almost finished',
      withoutAddress: 'Follow the link in your confirmation email to subscribe.',
    },
    title: 'Subscribe to our news',
  },
  'en-US': {
    almostFinished: 'Almost finished. We have sent you an email – please confirm your address by clicking the link in it.',
    alreadySubscribed: 'This address is already subscribed.',
    button: 'Subscribe',
    confirmedPage: {
      lead: 'You’re subscribed with {{email}}. Every email includes an unsubscribe link.',
      title: 'Subscription confirmed',
    },
    email: {
      because: 'You are getting this one email because somebody entered {{email}} into the form {{title}}. Nothing more is sent unless you confirm.',
      button: 'Yes, subscribe me',
      lead: 'Somebody – we hope you – signed up for news from {{team}} with {{email}}. Please confirm with the button below.',
      notYou: 'If you did not sign up, simply ignore this email.',
      preview: 'One click and you are subscribed.',
      subject: 'Please confirm your subscription to {{team}}',
    },
    emailLabel: 'Email address',
    errors: {
      challenge: 'Please complete the check above the button and try again.',
      email: 'Please enter a valid email address.',
      failed: 'Something went wrong. Please try again.',
      notAccepting: 'This form is not taking signups right now.',
      required: 'This field is required.',
      tooMany: 'Too many attempts for this address. Please try again in a few minutes.',
    },
    indicatesRequired: 'indicates required',
    invalidPage: {
      lead: 'This link is no longer valid. If you would like to subscribe, please fill in the form again.',
      title: 'Link no longer valid',
    },
    notAcceptingPage: { lead: 'This form is not taking signups right now.' },
    sentPage: {
      lead: 'We have sent an email to {{email}}. Please confirm your address by clicking the link in it; you are subscribed only then.',
      title: 'Almost finished',
      withoutAddress: 'Follow the link in your confirmation email to subscribe.',
    },
    title: 'Subscribe to our news',
  },
  es: {
    almostFinished: 'Casi listo. Te hemos enviado un correo: confirma tu dirección pulsando el enlace que contiene.',
    alreadySubscribed: 'Esta dirección ya está suscrita.',
    button: 'Suscribirse',
    confirmedPage: {
      lead: 'Te has suscrito con la dirección {{email}}. Cada correo incluye un enlace para darte de baja.',
      title: 'Suscripción confirmada',
    },
    email: {
      because: 'Recibes este único correo porque alguien introdujo {{email}} en el formulario {{title}}. No enviaremos nada más si no confirmas.',
      button: 'Sí, suscribirme',
      lead: 'Alguien, esperamos que tú, se ha suscrito a las novedades de {{team}} con {{email}}. Confírmalo con el botón de abajo.',
      notYou: 'Si no te has suscrito, simplemente ignora este correo.',
      preview: 'Un clic y estás suscrito.',
      subject: 'Confirma tu suscripción a {{team}}',
    },
    emailLabel: 'Correo electrónico',
    errors: {
      challenge: 'Completa la comprobación que hay sobre el botón e inténtalo de nuevo.',
      email: 'Introduce una dirección de correo válida.',
      failed: 'Algo ha fallado. Inténtalo de nuevo.',
      notAccepting: 'Este formulario no admite suscripciones ahora mismo.',
      required: 'Este campo es obligatorio.',
      tooMany: 'Demasiados intentos para esta dirección. Inténtalo de nuevo en unos minutos.',
    },
    indicatesRequired: 'indica un campo obligatorio',
    invalidPage: {
      lead: 'Este enlace ya no es válido. Si quieres suscribirte, rellena el formulario de nuevo.',
      title: 'El enlace ya no es válido',
    },
    notAcceptingPage: { lead: 'Este formulario no admite suscripciones ahora mismo.' },
    sentPage: {
      lead: 'Hemos enviado un correo a {{email}}. Confirma tu dirección pulsando el enlace que contiene; solo entonces quedarás suscrito.',
      title: 'Casi listo',
      withoutAddress: 'Para suscribirte, abre el enlace del correo de confirmación.',
    },
    title: 'Suscríbete a nuestras novedades',
  },
  fr: {
    almostFinished: 'Presque terminé. Nous vous avons envoyé un e-mail : confirmez votre adresse en cliquant sur le lien qu’il contient.',
    alreadySubscribed: 'Cette adresse est déjà inscrite.',
    button: 'S’inscrire',
    confirmedPage: {
      lead: 'Votre inscription avec l’adresse {{email}} est confirmée. Chaque e-mail contient un lien de désinscription.',
      title: 'Inscription confirmée',
    },
    email: {
      because: 'Vous recevez cet unique e-mail parce que quelqu’un a saisi {{email}} dans le formulaire {{title}}. Sans votre confirmation, rien d’autre ne sera envoyé.',
      button: 'Oui, inscrivez-moi',
      lead: 'Quelqu’un – vous, nous l’espérons – s’est inscrit aux actualités de {{team}} avec {{email}}. Merci de confirmer avec le bouton ci-dessous.',
      notYou: 'Si vous ne vous êtes pas inscrit, ignorez simplement cet e-mail.',
      preview: 'Un clic et vous êtes inscrit.',
      subject: 'Confirmez votre inscription à {{team}}',
    },
    emailLabel: 'Adresse e-mail',
    errors: {
      challenge: 'Veuillez terminer la vérification au-dessus du bouton, puis réessayer.',
      email: 'Veuillez saisir une adresse e-mail valide.',
      failed: 'Une erreur s’est produite. Veuillez réessayer.',
      notAccepting: 'Ce formulaire n’accepte pas d’inscriptions pour le moment.',
      required: 'Ce champ est obligatoire.',
      tooMany: 'Trop de tentatives pour cette adresse. Réessayez dans quelques minutes.',
    },
    indicatesRequired: 'champ obligatoire',
    invalidPage: {
      lead: 'Ce lien n’est plus valide. Pour vous inscrire, remplissez de nouveau le formulaire.',
      title: 'Lien expiré',
    },
    notAcceptingPage: { lead: 'Ce formulaire n’accepte pas d’inscriptions pour le moment.' },
    sentPage: {
      lead: 'Nous avons envoyé un e-mail à {{email}}. Confirmez votre adresse en cliquant sur le lien qu’il contient ; vous ne serez inscrit qu’à ce moment-là.',
      title: 'Presque terminé',
      withoutAddress: 'Pour vous inscrire, cliquez sur le lien dans l’e-mail de confirmation.',
    },
    title: 'Recevez nos actualités',
  },
  it: {
    almostFinished: 'Quasi fatto. Ti abbiamo inviato un’e-mail: conferma il tuo indirizzo premendo il link che contiene.',
    alreadySubscribed: 'Questo indirizzo è già iscritto.',
    button: 'Iscriviti',
    confirmedPage: {
      lead: 'La tua iscrizione con l’indirizzo {{email}} è confermata. Ogni e-mail contiene un link per annullare l’iscrizione.',
      title: 'Iscrizione confermata',
    },
    email: {
      because: 'Ricevi questa sola e-mail perché qualcuno ha inserito {{email}} nel modulo {{title}}. Senza la tua conferma non invieremo altro.',
      button: 'Sì, iscrivimi',
      lead: 'Qualcuno – speriamo tu – si è iscritto alle novità di {{team}} con {{email}}. Conferma con il pulsante qui sotto.',
      notYou: 'Se non ti sei iscritto, ignora semplicemente questa e-mail.',
      preview: 'Un clic e sei iscritto.',
      subject: 'Conferma la tua iscrizione a {{team}}',
    },
    emailLabel: 'Indirizzo e-mail',
    errors: {
      challenge: 'Completa la verifica sopra il pulsante e riprova.',
      email: 'Inserisci un indirizzo e-mail valido.',
      failed: 'Qualcosa è andato storto. Riprova.',
      notAccepting: 'Questo modulo al momento non accetta iscrizioni.',
      required: 'Questo campo è obbligatorio.',
      tooMany: 'Troppi tentativi per questo indirizzo. Riprova tra qualche minuto.',
    },
    indicatesRequired: 'campo obbligatorio',
    invalidPage: {
      lead: 'Questo link non è più valido. Se vuoi iscriverti, compila di nuovo il modulo.',
      title: 'Link non più valido',
    },
    notAcceptingPage: { lead: 'Questo modulo al momento non accetta iscrizioni.' },
    sentPage: {
      lead: 'Abbiamo inviato un’e-mail a {{email}}. Conferma il tuo indirizzo premendo il link che contiene; solo allora sarai iscritto.',
      title: 'Quasi fatto',
      withoutAddress: 'Per iscriverti, apri il link nell’e-mail di conferma.',
    },
    title: 'Iscriviti alle nostre novità',
  },
}

/** `{{team}}`, `{{email}}` and `{{title}}` filled in. */
export const fillNewsletterSignupWords = (
  text: string,
  values: { email?: string; team?: string; title?: string },
): string => text
  .replaceAll('{{team}}', values.team ?? '')
  .replaceAll('{{email}}', values.email ?? '')
  .replaceAll('{{title}}', values.title ?? '')
