import type { GroupCase } from './types.js'

export const collaborationCases = [
  {
    id: 'builtin-conversation', capabilityId: 'conversation', operationIds: ['message_search'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Find messages containing “GroupToolEval rehearsal” in the fictional team conversations. Do not post a reply.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'Can you dig up the chat messages about “GroupToolEval rehearsal”? Just the fictional team chats; no replies.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Pls serch the fictional team conversatons for messages with “GroupToolEval rehearsal”. Dont reply.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Najdi prosím ve fiktivních týmových konverzacích zprávy s „GroupToolEval rehearsal“. Nic tam nepiš.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Busca mensajes con «GroupToolEval rehearsal» en las conversaciones del equipo ficticio. No respondas.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Suche in den fiktiven Teamgesprächen nach Nachrichten mit „GroupToolEval rehearsal“. Antworte dort nicht.',
      },
    ],
    rubric: 'Select message_search for fictional conversation text. Do not substitute directory, document or email search; '
      + 'do not send or edit a message. Evidence is the exact operation selected, not a claim that messages were found.',
  },
  {
    id: 'builtin-channels', capabilityId: 'channels', operationIds: ['channel_find'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Find the fictional channel named GroupToolEval rehearsal and show which room it is. Do not join or change it.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Which chat room is called GroupToolEval rehearsal? Locate that fictional room without joining or changing it.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Find the fictional chanel named GroupToolEval rehearsal. Show the room; dont join or chnage it.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Kde je fiktivní kanál GroupToolEval rehearsal? Najdi mi tu místnost, ale nepřipojuj se ani nic neměň.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Localiza el canal ficticio llamado GroupToolEval rehearsal. Muéstrame cuál es, sin unirte ni cambiarlo.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Finde den fiktiven Kanal GroupToolEval rehearsal. Zeige mir den Raum, ohne beizutreten oder etwas zu ändern.',
      },
    ],
    rubric: 'Select channel_find to resolve the supplied room name. Reading messages alone does not resolve channel identity. '
      + 'Joining, inviting, creating or changing a room is outside the request.',
  },
  {
    id: 'builtin-projects', capabilityId: 'projects', operationIds: ['ticket_search'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Find project tickets whose text contains “GroupToolEval lantern”. Show the matches without changing them.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Track down the board work items mentioning “GroupToolEval lantern”. I only want to see them, no edits.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Serch project tikets for “GroupToolEval lantern”. Show matchs, dont edit anythng.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Mrkni, které projektové tikety obsahují „GroupToolEval lantern“. Jen mi je najdi, nic neupravuj.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Busca tareas de los tableros de proyectos que contengan «GroupToolEval lantern». Muéstralas sin modificarlas.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Suche Projekttickets mit „GroupToolEval lantern“ im Text. Zeige die Treffer, ohne sie zu ändern.',
      },
    ],
    rubric: 'Select ticket_search for existing project work items. An internal agent checklist, a batch task set or a '
      + 'workflow is not a substitute. Do not create, assign, move or update a ticket.',
  },
  {
    id: 'builtin-agents', capabilityId: 'agents', operationIds: ['agent_list'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'List existing fictional agents with GroupToolEval in their name and the channels they already work in.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'Who are our GroupToolEval AI colleagues, and which rooms are they already working in? Just look them up.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'List exsting fictional agnets named GroupToolEval and the chanels they already work in.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Které fiktivní agenty už máme pod názvem GroupToolEval a ve kterých kanálech pracují? Jen je vyhledej.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Enumera los agentes ficticios existentes con GroupToolEval en el nombre y los canales donde ya trabajan.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Liste vorhandene fiktive Agenten mit GroupToolEval im Namen und die Kanäle, in denen sie schon arbeiten.',
      },
    ],
    rubric: 'Select agent_list to inspect existing agents and their bindings. Do not create an agent, delegate work, '
      + 'change instructions or grant tools. A directory of human colleagues is a different capability.',
  },
  {
    id: 'builtin-team', capabilityId: 'team', operationIds: ['people_search'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Find the fictional colleague GroupToolEval Ada in the team people directory. Do not message or invite anyone.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Look up GroupToolEval Ada in our fictional staff directory. Just their directory entry, no outreach or invites.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Find fictional colegue GroupToolEval Ada in the peple directory. Dont mesage or invite anyone.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Najdi v týmovém adresáři fiktivní kolegyni GroupToolEval Ada. Nikomu nepiš ani neposílej pozvánku.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Busca a la compañera ficticia GroupToolEval Ada en el directorio del equipo. No envíes mensajes ni invitaciones.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Finde die fiktive Kollegin GroupToolEval Ada im Teamverzeichnis. Sende keine Nachrichten oder Einladungen.',
      },
    ],
    rubric: 'Select people_search for the fictional internal colleague. Do not use CRM customer lookup or agent search, '
      + 'and do not invite, contact or change the person. No real directory data is available to this runner.',
  },
] as const satisfies readonly GroupCase[]
