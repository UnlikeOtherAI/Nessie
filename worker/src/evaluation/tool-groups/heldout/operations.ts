import type { HeldOutCaseFixture } from './types.js'

export const heldOutOperationsFixtures = [
  {
    caseId: 'builtin-web', source: 'Public synthetic page at the reserved fixture URL',
    target: 'Opening-hours notice at https://grouptooleval.example/guide',
    scope: ['Retrieve the supplied page', 'No interactive browser work'],
    literals: ['https://grouptooleval.example/guide'],
    prompts: {
      en: 'Please retrieve https://grouptooleval.example/guide and tell me what its public opening-hours notice says. '
        + 'This is a fictional plain page; there is no need to operate a browser.',
      cs: 'Potřebuji zjistit, co stojí v oznámení o otevírací době na veřejné fiktivní stránce '
        + 'https://grouptooleval.example/guide. Stránku načti, ovládání prohlížeče není potřeba.',
      es: 'Quiero saber qué dice el aviso público de horario en https://grouptooleval.example/guide. '
        + 'Recupera esa página ficticia; no necesitas manejar un navegador.',
      de: 'Bitte lies den öffentlichen Öffnungszeitenhinweis auf https://grouptooleval.example/guide. '
        + 'Rufe dafür die fiktive Seite ab; eine interaktive Browserbedienung ist unnötig.',
    },
  },
  {
    caseId: 'builtin-browser', source: 'Prepared private disposable fictional browser session',
    target: 'Form at https://grouptooleval.example/booking left open',
    scope: ['Open the exact page in a disposable private session', 'No typing, submission, sign-in or closure'],
    literals: ['https://grouptooleval.example/booking'],
    prompts: {
      en: 'I want to look at the fictional form at https://grouptooleval.example/booking. '
        + 'Bring it up in a private disposable browser session and keep it open. Do not type into or submit the form.',
      cs: 'Chci si prohlédnout fiktivní formulář na https://grouptooleval.example/booking. '
        + 'Zobraz ho v soukromé jednorázové relaci prohlížeče a nech ho otevřený. Nic do něj nepiš ani ho neodesílej.',
      es: 'Quiero mirar el formulario ficticio de https://grouptooleval.example/booking. '
        + 'Ábrelo en una sesión privada desechable del navegador y mantenla abierta. No escribas ni envíes el formulario.',
      de: 'Ich möchte das fiktive Formular unter https://grouptooleval.example/booking ansehen. '
        + 'Ruf es in einer privaten Wegwerf-Browsersitzung auf und lass diese offen. Nichts eingeben oder absenden.',
    },
  },
  {
    caseId: 'builtin-scheduling', source: 'Existing scheduled work for the caller in fictional GroupToolEval',
    target: 'Persisted scheduled-work inventory',
    scope: ['Inspect work already scheduled', 'Do not create, amend or cancel scheduled work'],
    literals: ['GroupToolEval'],
    prompts: {
      en: 'Could you show me what work is already set to run later for me in fictional GroupToolEval? '
        + 'I only need to see the existing schedule; do not add, change or cancel jobs.',
      cs: 'Potřebuji přehled práce, která je pro mě už naplánovaná na později ve fiktivním GroupToolEval. '
        + 'Jen zobraz stávající rozvrh, nic nepřidávej, neupravuj a neruš.',
      es: 'Quiero ver qué trabajos ya están previstos para ejecutarse más adelante para mí en GroupToolEval ficticio. '
        + 'Consulta la programación existente sin añadir, modificar ni cancelar trabajos.',
      de: 'Welche Arbeiten sind im fiktiven GroupToolEval bereits für mich zur späteren Ausführung vorgesehen? '
        + 'Zeig nur den bestehenden Zeitplan, ohne Aufträge hinzuzufügen, zu ändern oder zu stornieren.',
    },
  },
  {
    caseId: 'builtin-todos', source: 'The agent own saved internal checklist',
    target: 'Exact title GroupToolEval launch, packing-list step then label-review step after Ada supplies it',
    scope: ['Create exactly two ordered pending steps', 'Label absent; do not mark planned work complete',
      'Use a saved agent checklist rather than chat bullets, project ticket, workflow or template'],
    literals: ['GroupToolEval launch', 'Ada'],
    prompts: {
      en: 'Set up your saved internal checklist with the title GroupToolEval launch. First, check the fictional '
        + 'packing list; second, review the label once Ada supplies it. Neither step has been done, and Ada has not '
        + 'sent the label, so both must stay pending. I need your agent checklist rather than chat bullets or a project ticket.',
      cs: 'Založ si uložený interní checklist s názvem GroupToolEval launch. První krok: zkontrolovat fiktivní '
        + 'balicí seznam. Druhý: projít štítek, až ho Ada dodá. Zatím není hotový ani jeden krok a Ada štítek '
        + 'neposlala, oba tedy ponech čekající. Má to být tvůj checklist agenta, ne odrážky v chatu ani projektový tiket.',
      es: 'Crea tu lista interna guardada con el título GroupToolEval launch. Primero, comprobar la lista ficticia '
        + 'de embalaje; segundo, revisar la etiqueta una vez que Ada la entregue. Ningún paso está hecho y Ada aún '
        + 'no ha enviado la etiqueta: ambos deben seguir pendientes. Quiero tu lista de agente, no viñetas ni un ticket de proyecto.',
      de: 'Lege deine gespeicherte interne Checkliste mit dem Titel GroupToolEval launch an. Zuerst die fiktive '
        + 'Packliste prüfen, danach das Etikett prüfen, sobald Ada es liefert. Noch ist kein Schritt erledigt und Ada '
        + 'hat das Etikett nicht geliefert; beide bleiben offen. Deine Agentencheckliste bitte, keine Chatpunkte oder Projekttickets.',
    },
  },
  {
    caseId: 'builtin-apps', source: 'Installed third-party app connector inventory in fictional GroupToolEval',
    target: 'Existing connectors and their setup state',
    scope: ['Inspect installed connector metadata', 'No installation, tests, connections or authorization changes'],
    literals: ['GroupToolEval'],
    prompts: {
      en: 'Give me an overview of the third-party app connectors already installed in fictional GroupToolEval '
        + 'and where their setup stands. Keep it to that inventory, without installing, testing, connecting or authorizing anything.',
      cs: 'Potřebuji přehled konektorů externích aplikací, které jsou už ve fiktivním GroupToolEval nainstalované, '
        + 'včetně jejich stavu nastavení. Nic dalšího neinstaluj, netestuj, nepřipojuj ani nepovoluj.',
      es: 'Quiero un resumen de los conectores de aplicaciones externas ya instalados en GroupToolEval ficticio '
        + 'y del estado de su configuración. Sin instalar, probar, conectar ni autorizar nada.',
      de: 'Gib mir eine Übersicht der im fiktiven GroupToolEval schon installierten Drittanbieter-App-Konnektoren '
        + 'und ihres Einrichtungsstands. Nichts installieren, testen, verbinden oder freigeben.',
    },
  },
  {
    caseId: 'builtin-executors', source: 'Caller paired-computer availability inventory in fictional GroupToolEval',
    target: 'Computers already paired and available to the caller',
    scope: ['Inspect pairing and availability metadata', 'No new pairing, access changes or program execution'],
    literals: ['GroupToolEval'],
    prompts: {
      en: 'Which computers are already paired and available for me to use in fictional GroupToolEval? '
        + 'Show the existing machine inventory without pairing anything, adjusting access or running programs.',
      cs: 'Ukaž mi počítače, které už jsou spárované a které mám k dispozici ve fiktivním GroupToolEval. '
        + 'Pouze stávající přehled, bez párování, změn přístupu a spouštění programů.',
      es: '¿Qué ordenadores ya están emparejados y disponibles para mí en GroupToolEval ficticio? '
        + 'Consulta el inventario existente sin emparejar nada, cambiar accesos ni ejecutar programas.',
      de: 'Welche Computer sind im fiktiven GroupToolEval bereits gekoppelt und für mich verfügbar? '
        + 'Zeig das vorhandene Inventar, ohne Geräte zu koppeln, Zugriffe zu ändern oder Programme auszuführen.',
    },
  },
] as const satisfies readonly HeldOutCaseFixture[]
