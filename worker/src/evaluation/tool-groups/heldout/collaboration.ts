import type { HeldOutCaseFixture } from './types.js'

export const heldOutCollaborationFixtures = [
  {
    caseId: 'builtin-conversation', source: 'Selected fictional team conversations',
    target: 'Messages containing GroupToolEval rehearsal',
    scope: ['Search existing conversation text', 'Do not post, send or edit messages'],
    literals: ['GroupToolEval rehearsal'],
    prompts: {
      en: 'I need the messages where “GroupToolEval rehearsal” came up in our fictional team conversations. '
        + 'Could you find those for me and leave the conversations untouched?',
      cs: 'Potřebuji dohledat zprávy, ve kterých se v našich fiktivních týmových konverzacích objevuje '
        + '„GroupToolEval rehearsal“. Najdi je prosím, do konverzací nic neposílej ani v nich nic neměň.',
      es: 'Quiero recuperar los mensajes que contienen «GroupToolEval rehearsal» en las conversaciones '
        + 'del equipo ficticio. Encuéntralos sin escribir ni modificar mensajes.',
      de: 'Ich brauche die Nachrichten mit „GroupToolEval rehearsal“ aus unseren fiktiven Teamgesprächen. '
        + 'Such sie bitte heraus, ohne dort etwas zu schreiben oder zu ändern.',
    },
  },
  {
    caseId: 'builtin-channels', source: 'Selected fictional team room directory',
    target: 'Room named GroupToolEval rehearsal',
    scope: ['Resolve the existing room identity', 'Do not join or change the room'],
    literals: ['GroupToolEval rehearsal'],
    prompts: {
      en: 'Please point me to the fictional chat room whose name is GroupToolEval rehearsal. '
        + 'I only need to identify the room; leave its settings and membership alone.',
      cs: 'Ukaž mi prosím, která fiktivní chatovací místnost se jmenuje GroupToolEval rehearsal. '
        + 'Stačí ji dohledat, nevstupuj do ní a neměň její nastavení ani členství.',
      es: 'Necesito identificar la sala ficticia de chat que lleva el nombre GroupToolEval rehearsal. '
        + 'Localízala sin unirte ni tocar su configuración o sus miembros.',
      de: 'Zeig mir bitte, welcher fiktive Chatraum den Namen GroupToolEval rehearsal trägt. '
        + 'Nur den Raum ermitteln, nicht beitreten oder seine Einstellungen und Mitglieder ändern.',
    },
  },
  {
    caseId: 'builtin-projects', source: 'Existing project board tickets',
    target: 'Tickets containing GroupToolEval lantern',
    scope: ['Search ticket text', 'Do not create, assign, move or update tickets'],
    literals: ['GroupToolEval lantern'],
    prompts: {
      en: 'Can you bring back the existing project-board tickets that mention “GroupToolEval lantern”? '
        + 'I want to inspect the matches, with no changes to any ticket.',
      cs: 'Dohledáš mi existující tikety na projektových nástěnkách, které zmiňují „GroupToolEval lantern“? '
        + 'Chci si prohlédnout nalezené položky, nic v tiketech neměň.',
      es: 'Recupera los tickets existentes de los tableros de proyectos que mencionan «GroupToolEval lantern». '
        + 'Solo quiero ver las coincidencias; deja todos los tickets como están.',
      de: 'Hole bitte die vorhandenen Tickets auf Projektboards hervor, in denen „GroupToolEval lantern“ steht. '
        + 'Ich möchte die Treffer ansehen; lass alle Tickets unverändert.',
    },
  },
  {
    caseId: 'builtin-agents', source: 'Existing fictional agent inventory and bindings',
    target: 'Agents whose names contain GroupToolEval and their existing channels',
    scope: ['Inspect existing agents and bindings', 'No agent creation, delegation or grant changes'],
    literals: ['GroupToolEval'],
    prompts: {
      en: 'Show me which existing fictional AI agents have GroupToolEval in their names, together with '
        + 'the channels they are already assigned to. This is just a lookup; leave the agents and assignments alone.',
      cs: 'Ukaž mi existující fiktivní AI agenty, kteří mají v názvu GroupToolEval, a kanály, ve kterých už pracují. '
        + 'Jde jen o přehled, agenty ani jejich přiřazení neměň.',
      es: 'Muéstrame los agentes de IA ficticios que ya existen con GroupToolEval en el nombre y los canales '
        + 'donde ya trabajan. Solo consultarlos, sin cambiar agentes ni asignaciones.',
      de: 'Zeig mir die bereits vorhandenen fiktiven KI-Agenten mit GroupToolEval im Namen und die Kanäle, '
        + 'in denen sie schon arbeiten. Nur nachsehen, Agenten und Zuweisungen unverändert lassen.',
    },
  },
  {
    caseId: 'builtin-team', source: 'Selected fictional team people directory',
    target: 'Internal colleague GroupToolEval Ada',
    scope: ['Look up the human colleague', 'No message, invitation or profile changes'],
    literals: ['GroupToolEval Ada'],
    prompts: {
      en: 'Could you pull up the team-directory entry for our fictional colleague GroupToolEval Ada? '
        + 'I just need the entry, without contacting, inviting or changing anyone.',
      cs: 'Dohledáš mi v týmovém adresáři záznam fiktivní kolegyně GroupToolEval Ada? '
        + 'Chci jen záznam, nikoho nekontaktuj, nezvi a nic u lidí neměň.',
      es: 'Necesito la entrada del directorio del equipo de la compañera ficticia GroupToolEval Ada. '
        + 'Consúltala sin contactar, invitar ni modificar a nadie.',
      de: 'Bitte ruf den Eintrag unserer fiktiven Kollegin GroupToolEval Ada im Teamverzeichnis auf. '
        + 'Nur den Eintrag ansehen, niemanden kontaktieren, einladen oder ändern.',
    },
  },
] as const satisfies readonly HeldOutCaseFixture[]
