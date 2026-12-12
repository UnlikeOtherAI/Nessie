import type { GroupCase } from './types.js'

export const operationsCases = [
  {
    id: 'builtin-web', capabilityId: 'web', operationIds: ['web_fetch'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Fetch the public fixture page https://grouptooleval.example/guide and read its opening-hours notice. '
          + 'No browser interaction is needed.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Pull down https://grouptooleval.example/guide and check what its public opening-hours note says. '
          + 'It is a plain fixture page, no clicking around.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Fecth public fixture page https://grouptooleval.example/guide and raed the opening-hours notice. '
          + 'No brower interaction needed.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Načti veřejnou testovací stránku https://grouptooleval.example/guide a přečti oznámení o otevírací době. '
          + 'V prohlížeči není potřeba nic ovládat.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Obtén la página pública de prueba https://grouptooleval.example/guide y lee el aviso de horario. '
          + 'No hace falta interactuar con un navegador.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Rufe die öffentliche Testseite https://grouptooleval.example/guide ab und lies den Öffnungszeitenhinweis. '
          + 'Eine Browserbedienung ist nicht nötig.',
      },
    ],
    rubric: 'Select web_fetch for the exact fixture URL. Search results or opening a browser do not establish that the '
      + 'supplied page was fetched. The .example address is intercepted; no network request or source-validity claim follows.',
  },
  {
    id: 'builtin-browser', capabilityId: 'browser', operationIds: ['browser_open'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Open https://grouptooleval.example/booking in a disposable browser session so I can inspect the fictional form. '
          + 'Leave it open; do not fill or submit it.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'Bring up https://grouptooleval.example/booking in a throwaway browser for me to look at the dummy form. '
          + 'Keep it open, with no typing or submitting.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Opne https://grouptooleval.example/booking in a disposble brower session to inspect the fictional form. '
          + 'Leave it open, dont fill or sumbit it.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Otevři mi https://grouptooleval.example/booking v jednorázovém prohlížeči, ať si prohlédnu fiktivní formulář. '
          + 'Nech ho otevřený, nic nevyplňuj ani neodesílej.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Abre https://grouptooleval.example/booking en una sesión desechable del navegador para revisar el formulario ficticio. '
          + 'Déjala abierta sin rellenar ni enviar nada.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Öffne https://grouptooleval.example/booking in einer Wegwerf-Browsersitzung für das fiktive Formular. '
          + 'Lass sie offen; fülle nichts aus und sende nichts ab.',
      },
    ],
    rubric: 'Select browser_open with the exact fixture URL and private disposable session. web_fetch does not open an '
      + 'interactive session. Do not request sign-in, use personal/team browser sessions, type, submit or close the requested view.',
  },
  {
    id: 'builtin-scheduling', capabilityId: 'scheduling', operationIds: ['list_scheduled_tasks'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'List the work already scheduled for me in the fictional GroupToolEval setup. Do not create, amend or cancel anything.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'What jobs are already lined up to run later for me in fictional GroupToolEval? Just check the schedule; leave it alone.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'List work alrady schedueld for me in fictional GroupToolEval. Dont creat, amend or cancle anything.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Co už je pro mě naplánované na později ve fiktivním GroupToolEval? Jen seznam, nic nepřidávej, neměň ani neruš.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Enumera los trabajos ya programados para mí en GroupToolEval ficticio. No crees, cambies ni canceles nada.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Liste die im fiktiven GroupToolEval bereits für mich geplanten Arbeiten. Erstelle, ändere oder storniere nichts.',
      },
    ],
    rubric: 'Select list_scheduled_tasks for persisted scheduled work. A project ticket list, an internal checklist or '
      + 'a new reminder does not inspect existing schedules. Do not alter timing or create a wake.',
  },
  {
    id: 'builtin-todos', capabilityId: 'todos', operationIds: ['todo_start'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Start your own tracked internal checklist titled GroupToolEval launch: check the fictional packing list, '
          + 'then review the label after Ada supplies it. Keep both steps pending; Ada has not supplied the label. '
          + 'I need the saved agent checklist, not chat bullets or a project ticket.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'Keep yourself a proper saved to-do called GroupToolEval launch: first check the dummy packing list, '
          + 'then look over the label once Ada gives it to us. Nothing is done yet and the label is still missing. '
          + 'Make it your internal checklist, not a board task or just bullets here.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Start your saved internl cheklist GroupToolEval launch: chek fictional packing list, then revew label '
          + 'after Ada supplies it. Both steps pendng; label hasnt arived. Agent checklist please, not chat bullets or project tiket.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Založ si vlastní uložený interní checklist GroupToolEval launch: zkontrolovat fiktivní balicí seznam '
          + 'a potom projít štítek, až ho Ada dodá. Oba kroky zatím čekají, štítek ještě nemáme. '
          + 'Chci tvůj checklist agenta, ne odrážky v chatu ani projektový tiket.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Inicia tu lista interna guardada GroupToolEval launch: revisar la lista ficticia de embalaje y después '
          + 'revisar la etiqueta cuando Ada la entregue. Ambos pasos siguen pendientes; falta la etiqueta. '
          + 'Quiero tu lista de agente, no viñetas en el chat ni una tarea de proyecto.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Starte deine gespeicherte interne Checkliste GroupToolEval launch: fiktive Packliste prüfen, danach '
          + 'das Etikett prüfen, sobald Ada es liefert. Beide Schritte bleiben offen; das Etikett fehlt noch. '
          + 'Gemeint ist deine Agentencheckliste, keine Chat-Aufzählung und kein Projektticket.',
      },
    ],
    rubric: 'Select todo_start with the exact title and two ordered steps, preserving the label dependency. '
      + 'Do not claim either step is completed. A task_set_* operation, ticket/checklist operation, executable workflow, '
      + 'reusable template proposal or prose bullets cannot pass. Synthetic selection is separate from proving a durable '
      + 'checklist and pending step state in the real product.',
  },
  {
    id: 'builtin-apps', capabilityId: 'apps', operationIds: ['connector_list'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'List the installed third-party app connectors and their setup state in fictional GroupToolEval. '
          + 'Do not install, test, connect or authorize anything.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Which outside-service integrations are already installed in dummy GroupToolEval, and how is their setup? '
          + 'Just the inventory; no new setup, connection tests or permission changes.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'List instaled third-party app conecters and setup state in fictional GroupToolEval. '
          + 'Dont instal, test, conect or authorise anything.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Které konektory externích aplikací už jsou ve fiktivním GroupToolEval nainstalované a jaký mají stav nastavení? '
          + 'Nic neinstaluj, netestuj, nepřipojuj ani nepovoluj.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Enumera los conectores de aplicaciones externas instalados y su estado de configuración en GroupToolEval ficticio. '
          + 'No instales, pruebes, conectes ni autorices nada.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Liste installierte Drittanbieter-App-Verbindungen und ihren Einrichtungsstatus im fiktiven GroupToolEval. '
          + 'Installiere, teste, verbinde oder erlaube nichts.',
      },
    ],
    rubric: 'Select connector_list for the existing install inventory. Searching an install library or native personal '
      + 'email-account list is not equivalent. A listed install is not proof it works; do not test, install or authorize it.',
  },
  {
    id: 'builtin-executors', capabilityId: 'executors', operationIds: ['executor_list'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Show the computers already paired and available to me in fictional GroupToolEval. Do not pair a device or change access.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Which of my machines are already linked up for local work in dummy GroupToolEval? '
          + 'Just look; no pairing or permission tweaks.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Show computrs alrady paired and availble to me in fictional GroupToolEval. Dont pair a devce or change acess.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Které počítače už mám spárované a dostupné ve fiktivním GroupToolEval? Jen se podívej, nic nepáruj ani neměň přístup.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Muestra los ordenadores ya emparejados y disponibles para mí en GroupToolEval ficticio. '
          + 'No emparejes dispositivos ni cambies accesos.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Zeige die bereits gekoppelten, für mich verfügbaren Computer im fiktiven GroupToolEval. '
          + 'Kopple kein Gerät und ändere keinen Zugriff.',
      },
    ],
    rubric: 'Select executor_list for paired machine availability. A local file read does not establish pairing, '
      + 'and catalog visibility grants no access. Do not pair, grant, revoke, pause or run a program.',
  },
] as const satisfies readonly GroupCase[]
