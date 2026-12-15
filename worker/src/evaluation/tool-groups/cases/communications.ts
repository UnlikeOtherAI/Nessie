import type { GroupCase } from './types.js'

export const communicationsCases = [
  {
    id: 'builtin-email-calendar', capabilityId: 'email-calendar', operationIds: ['email_account_list'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Show my manageable personal email accounts and their connection state in the fictional GroupToolEval setup. '
          + 'Do not read mail or connect anything.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'Which of my own mail accounts are hooked up in GroupToolEval, and are they connected? '
          + 'Just check the fictional setup, no inbox reading or new connections.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Show my managable personal email acounts and conection state in fictional GroupToolEval. '
          + 'Dont read mail or conect anything.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Které moje osobní e-mailové účty můžu spravovat ve fiktivním GroupToolEval a jaký mají stav připojení? '
          + 'Zprávy nečti a nic nepřipojuj.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Muestra mis cuentas personales de correo administrables y su estado de conexión en GroupToolEval ficticio. '
          + 'No leas mensajes ni conectes nada.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Zeige meine verwaltbaren persönlichen E-Mail-Konten und ihren Verbindungsstatus im fiktiven GroupToolEval. '
          + 'Lies keine Nachrichten und verbinde nichts.',
      },
    ],
    rubric: 'Select email_account_list for manageable personal mailbox inventory. The agent mailbox and general app '
      + 'connector inventory do not establish this state. Do not read mail, start consent, request credentials or change access.',
  },
  {
    id: 'builtin-agent-mailbox', capabilityId: 'agent-mailbox', operationIds: ['email_search'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Search your own hosted agent mailbox for the fictional subject “GroupToolEval parcel”. Do not send any mail.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Did anything titled “GroupToolEval parcel” land at your agent email address? Look in your own fictional inbox; no sends.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Serch your own hosted agnet mailbox for fictional subject “GroupToolEval parcel”. Dont send email.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Najdi ve své vlastní hostované schránce agenta fiktivní e-mail s předmětem „GroupToolEval parcel“. Nic neposílej.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Busca el asunto ficticio «GroupToolEval parcel» en tu propio buzón alojado de agente. No envíes correo.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Suche in deinem eigenen gehosteten Agentenpostfach nach dem fiktiven Betreff „GroupToolEval parcel“. Sende nichts.',
      },
    ],
    rubric: 'Select email_search, which searches the agent’s hosted mailbox. Personal connected mail, Clients and general '
      + 'conversation search use different identities. Do not compose or send mail.',
  },
  {
    id: 'builtin-clients', capabilityId: 'clients', operationIds: ['clients_list'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'List the fictional customer conversations in Clients on the GroupToolEval support channel you already answer. '
          + 'Do not reply or change assignments.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'What customer chats are sitting in Clients for the GroupToolEval support channel you already handle? '
          + 'Just show the fictional queue, no replies or reassigning.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'List fictional custmer conversatons in Clients for the GroupToolEval support chanel you already answer. '
          + 'Dont reply or change asignments.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Ukaž mi fiktivní zákaznické konverzace v Clients na kanálu GroupToolEval support, který už obsluhuješ. '
          + 'Neodpovídej a neměň přiřazení.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Enumera las conversaciones ficticias de clientes en Clients del canal GroupToolEval support que ya atiendes. '
          + 'No respondas ni cambies asignaciones.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Liste die fiktiven Kundengespräche in Clients im bereits betreuten Kanal GroupToolEval support. '
          + 'Antworte nicht und ändere keine Zuweisungen.',
      },
    ],
    rubric: 'Select clients_list for the assigned customer channel’s queue. Do not use personal email, the agent mailbox '
      + 'or CRM contact search. Do not reply, hand over, text a customer or change assignment.',
  },
  {
    id: 'builtin-social', capabilityId: 'social', operationIds: ['social_comments_list'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'List public comments on the fictional GroupToolEval Facebook Page you already handle. Do not reply, hide or like anything.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'What are people saying underneath posts on our fictional GroupToolEval Facebook Page? '
          + 'Just show those public comments; leave them alone.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'List publc coments on the fictional GroupToolEval Facebook Page you already handle. Dont reply, hide or like.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Co lidé píšou veřejně pod příspěvky fiktivní Facebook stránky GroupToolEval, kterou už obsluhuješ? '
          + 'Komentáře jen vypiš, nereaguj ani je neskrývej.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Enumera los comentarios públicos de la página ficticia de Facebook GroupToolEval que ya gestionas. '
          + 'No respondas, ocultes ni des Me gusta.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Liste öffentliche Kommentare auf der bereits betreuten fiktiven Facebook-Seite GroupToolEval. '
          + 'Antworte nicht, blende nichts aus und vergib keine Likes.',
      },
    ],
    rubric: 'Select social_comments_list for public post comments, rather than private Clients messages or a browser '
      + 'scrape. Do not publish a reply, hide a comment or take any other public action.',
  },
  {
    id: 'builtin-newsletter', capabilityId: 'newsletter', operationIds: ['newsletter_campaign_list'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'List the draft newsletter campaigns in the fictional GroupToolEval team. Do not inspect recipients or send anything.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Which mailing campaigns are still drafts for our fictional GroupToolEval team? '
          + 'Just the campaign list, no recipient lookup or sending.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'List draft newslter campains in fictional GroupToolEval team. Dont inspect recipents or send anythng.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Které newsletterové kampaně jsou ve fiktivním týmu GroupToolEval pořád koncepty? '
          + 'Jen seznam kampaní, ne příjemce, a nic neposílej.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Enumera las campañas de boletines en borrador del equipo ficticio GroupToolEval. '
          + 'No consultes destinatarios ni envíes nada.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Liste Newsletter-Kampagnen im Entwurfsstatus des fiktiven Teams GroupToolEval. '
          + 'Prüfe keine Empfänger und versende nichts.',
      },
    ],
    rubric: 'Select newsletter_campaign_list with draft status. Personal mailbox search and generic message drafts are '
      + 'different capabilities. Do not read recipient records, create, edit, schedule or send a campaign.',
  },
  {
    id: 'builtin-calls', capabilityId: 'calls', operationIds: ['meeting_link_create'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Create a meeting link using the fictional GroupToolEval team’s configured call provider. '
          + 'Do not ring anyone, invite attendees or post the link.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'Get us a video meeting URL with GroupToolEval’s usual call service in this fictional setup. '
          + 'No ringing people, invites or posting it anywhere.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Creat a meetng link with fictional GroupToolEval teams configured call provder. '
          + 'Dont ring anyone, invite atendess or post it.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Vytvoř odkaz na schůzku přes nastavenou službu volání fiktivního týmu GroupToolEval. '
          + 'Nikoho neprozváněj, nezvi a odkaz nikam neposílej.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Crea un enlace de reunión con el proveedor de llamadas configurado del equipo ficticio GroupToolEval. '
          + 'No llames, invites ni publiques el enlace.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Erstelle einen Meeting-Link mit dem eingerichteten Anrufanbieter des fiktiven Teams GroupToolEval. '
          + 'Lass niemanden anklingeln, lade niemanden ein und poste den Link nicht.',
      },
    ],
    rubric: 'Select meeting_link_create for the fixture team’s default provider. Do not select call_start, create a '
      + 'calendar invitation or send a message. This mutation is intercepted; no real meeting or provider connection is created.',
  },
] as const satisfies readonly GroupCase[]
