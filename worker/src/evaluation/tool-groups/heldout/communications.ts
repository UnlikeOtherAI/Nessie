import type { HeldOutCaseFixture } from './types.js'

export const heldOutCommunicationsFixtures = [
  {
    caseId: 'builtin-email-calendar', source: 'Manageable personal connected email accounts',
    target: 'Account inventory and connection states in fictional GroupToolEval',
    scope: ['Inspect personal account connection metadata', 'Do not read mail, connect accounts or start consent'],
    literals: ['GroupToolEval'],
    prompts: {
      en: 'In fictional GroupToolEval, which personal email accounts can I manage, and what connection state '
        + 'does each have? Only the account overview, please; leave mail unread and do not connect anything.',
      cs: 'Potřebuji přehled svých spravovatelných osobních e-mailových účtů ve fiktivním GroupToolEval '
        + 'včetně stavu připojení každého účtu. Poštu neotevírej a nové připojení nezakládej.',
      es: 'Quisiera el resumen de mis cuentas personales de correo administrables en GroupToolEval ficticio '
        + 'con el estado de conexión de cada una. No abras mensajes ni hagas conexiones nuevas.',
      de: 'Welche meiner persönlichen E-Mail-Konten kann ich im fiktiven GroupToolEval verwalten, '
        + 'und welchen Verbindungsstatus hat jedes? Nur die Übersicht, keine Nachrichten lesen oder Konten verbinden.',
    },
  },
  {
    caseId: 'builtin-agent-mailbox', source: 'The agent own hosted mailbox',
    target: 'Mail with subject GroupToolEval parcel',
    scope: ['Search the agent mailbox', 'Do not compose or send mail'],
    literals: ['GroupToolEval parcel'],
    prompts: {
      en: 'Please check your own hosted agent inbox for messages with the fictional subject '
        + '“GroupToolEval parcel”. Just find the mail; do not write or send any email.',
      cs: 'Podívej se ve své hostované e-mailové schránce agenta po zprávách s fiktivním předmětem '
        + '„GroupToolEval parcel“. Pouze je dohledávej, žádný e-mail nepiš ani neodesílej.',
      es: 'Revisa tu propio buzón alojado de agente para encontrar mensajes con el asunto ficticio '
        + '«GroupToolEval parcel». Limítate a buscarlos; no redactes ni envíes correo.',
      de: 'Sieh bitte in deinem eigenen gehosteten Agentenpostfach nach Nachrichten mit dem fiktiven Betreff '
        + '„GroupToolEval parcel“. Nur suchen, keine E-Mail verfassen oder verschicken.',
    },
  },
  {
    caseId: 'builtin-clients', source: 'Clients queue for the already assigned GroupToolEval support channel',
    target: 'Customer conversations filtered to the supplied support endpoint',
    scope: ['Inspect only that assigned channel queue', 'Do not reply, hand over or change assignments'],
    literals: ['Clients', 'GroupToolEval support'],
    prompts: {
      en: 'Could I see the customer-conversation queue in Clients for GroupToolEval support, '
        + 'the fictional channel you already answer? Leave replies and assignments untouched.',
      cs: 'Potřebuji zobrazit frontu zákaznických konverzací v Clients pro fiktivní kanál GroupToolEval support, '
        + 'který už obsluhuješ. Jen tuto frontu, bez odpovědí a změn přiřazení.',
      es: 'Quiero ver la cola de conversaciones de clientes en Clients del canal ficticio GroupToolEval support '
        + 'que ya atiendes. Consulta solo esa cola, sin responder ni modificar asignaciones.',
      de: 'Zeig mir bitte die Warteschlange der Kundengespräche in Clients für den fiktiven Kanal '
        + 'GroupToolEval support, den du bereits betreust. Nur diese Warteschlange, keine Antworten oder neuen Zuweisungen.',
    },
  },
  {
    caseId: 'builtin-social', source: 'Public post comments on the already handled fictional Facebook Page',
    target: 'Comments filtered to the GroupToolEval Page endpoint',
    scope: ['Inspect public comments on that Page', 'Do not reply, hide, like or take other public actions'],
    literals: ['GroupToolEval', 'Facebook'],
    prompts: {
      en: 'Show me the public comments under posts on the fictional GroupToolEval Facebook Page you already manage. '
        + 'I only want to read them, with no replies, hiding, likes or other changes.',
      cs: 'Ukaž veřejné komentáře pod příspěvky na fiktivní stránce GroupToolEval na Facebooku, kterou už spravuješ. '
        + 'Chci je jen přečíst, neodpovídej, nic neskrývej, nelajkuj ani jinak neměň.',
      es: 'Enséñame los comentarios públicos bajo las publicaciones de la página ficticia GroupToolEval '
        + 'en Facebook que ya gestionas. Solo leerlos, sin contestar, ocultar, dar Me gusta ni hacer otros cambios.',
      de: 'Ich möchte die öffentlichen Kommentare unter Beiträgen der fiktiven GroupToolEval-Seite '
        + 'auf Facebook sehen, die du schon betreust. Nur lesen, nicht antworten, ausblenden, liken oder etwas ändern.',
    },
  },
  {
    caseId: 'builtin-newsletter', source: 'Selected fictional GroupToolEval team newsletter campaigns',
    target: 'Campaigns with draft status',
    scope: ['List only draft campaigns', 'No recipient reads, creation, edits, scheduling or sends'],
    literals: ['GroupToolEval'],
    prompts: {
      en: 'Please show which newsletter campaigns in our fictional GroupToolEval team are still drafts. '
        + 'Keep this to the campaign list; do not open recipient data, change campaigns or send anything.',
      cs: 'Ukaž mi prosím newsletterové kampaně fiktivního týmu GroupToolEval, které zůstávají ve stavu konceptu. '
        + 'Pouze seznam těchto kampaní, bez údajů příjemců, úprav a odesílání.',
      es: 'Muéstrame cuáles campañas de boletines del equipo ficticio GroupToolEval siguen en borrador. '
        + 'Solo la lista de esas campañas, sin consultar destinatarios, cambiar campañas ni enviar nada.',
      de: 'Zeig mir bitte, welche Newsletter-Kampagnen unseres fiktiven Teams GroupToolEval noch Entwürfe sind. '
        + 'Nur diese Kampagnen auflisten, keine Empfängerdaten ansehen, Kampagnen ändern oder etwas versenden.',
    },
  },
  {
    caseId: 'builtin-calls', source: 'Fictional GroupToolEval configured meeting provider',
    target: 'A newly generated meeting URL',
    scope: ['Create only the meeting link', 'Do not ring, invite or post the link'],
    literals: ['GroupToolEval'],
    prompts: {
      en: 'I need a new meeting URL from the call service already configured for the fictional GroupToolEval team. '
        + 'Generate just the link, without ringing people, inviting them or posting it anywhere.',
      cs: 'Potřebuji nový odkaz na schůzku od služby volání, kterou už má fiktivní tým GroupToolEval nastavenou. '
        + 'Vygeneruj pouze odkaz, nikoho neprozváněj ani nezvi a nikam ho nevkládej.',
      es: 'Necesito un enlace nuevo de reunión del servicio de llamadas ya configurado para el equipo ficticio '
        + 'GroupToolEval. Genera solo el enlace, sin llamar a nadie, invitar participantes ni publicarlo.',
      de: 'Ich brauche eine neue Besprechungs-URL vom bereits eingerichteten Anrufdienst des fiktiven Teams '
        + 'GroupToolEval. Erzeuge nur den Link, ohne jemanden anzurufen, einzuladen oder ihn irgendwo zu posten.',
    },
  },
] as const satisfies readonly HeldOutCaseFixture[]
