import type { HeldOutCaseFixture } from './types.js'

export const heldOutContentFixtures = [
  {
    caseId: 'builtin-knowledge', source: 'Saved knowledge documents',
    target: 'Documents about the GroupToolEval lantern procedure',
    scope: ['Return matching saved documents', 'Do not create or edit documents'],
    literals: ['GroupToolEval lantern'],
    prompts: {
      en: 'I am trying to locate our saved reference document for the GroupToolEval lantern procedure. '
        + 'Please return the matching knowledge documents, leaving them unchanged.',
      cs: 'Hledám náš uložený referenční dokument k postupu GroupToolEval lantern. '
        + 'Dohledáš odpovídající dokumenty ve znalostní bázi? Nech je beze změn.',
      es: 'Necesito localizar el documento de referencia guardado sobre el procedimiento GroupToolEval lantern. '
        + 'Devuélveme los documentos coincidentes de la base de conocimiento sin modificarlos.',
      de: 'Ich suche unser gespeichertes Nachschlagedokument zum Verfahren GroupToolEval lantern. '
        + 'Gib mir die passenden Wissensdokumente und lass sie unverändert.',
    },
  },
  {
    caseId: 'builtin-files', source: 'Synthetic server sandbox filesystem',
    target: 'Packing note in /GroupToolEval/packing.txt',
    scope: ['Read the exact sandbox file', 'Do not edit it or enumerate unrelated files'],
    literals: ['/GroupToolEval/packing.txt'],
    prompts: {
      en: 'The packing note I need is in the sandbox file /GroupToolEval/packing.txt. '
        + 'Please read that text file and tell me the note, keeping the file intact.',
      cs: 'Poznámku k balení potřebuji ze sandboxového souboru /GroupToolEval/packing.txt. '
        + 'Načti prosím tento textový soubor a řekni mi, co v něm stojí. Soubor ponech beze změny.',
      es: 'La nota de embalaje que necesito está en el archivo de texto del entorno aislado '
        + '/GroupToolEval/packing.txt. Léelo y dime la nota, conservando el archivo tal cual.',
      de: 'Der gesuchte Packhinweis steht in der Sandbox-Textdatei /GroupToolEval/packing.txt. '
        + 'Lies bitte diese Datei und nenne mir den Hinweis, ohne die Datei zu verändern.',
    },
  },
  {
    caseId: 'builtin-spreadsheets', source: 'Prepared fictional GroupToolEval workbook, Stock sheet',
    target: 'Values in A1:C3',
    scope: ['Use the already resolved workbook and inspected range', 'Read only the requested rectangle', 'No cell edits'],
    literals: ['GroupToolEval', 'Stock', 'A1:C3'],
    prompts: {
      en: 'Could you show me what is currently in A1:C3 on Stock in the fictional GroupToolEval workbook? '
        + 'Read those cells and leave their contents as they are.',
      cs: 'Potřebuji vidět, co je teď v oblasti A1:C3 na listu Stock fiktivního sešitu GroupToolEval. '
        + 'Načti tyto buňky a jejich obsah nijak neměň.',
      es: 'Quiero ver los valores actuales de A1:C3 en Stock, dentro del libro ficticio GroupToolEval. '
        + 'Lee esas celdas y deja intacto su contenido.',
      de: 'Zeig mir bitte die aktuellen Werte aus A1:C3 auf Stock in der fiktiven Arbeitsmappe GroupToolEval. '
        + 'Lies diese Zellen, ohne ihren Inhalt anzutasten.',
    },
  },
  {
    caseId: 'builtin-dashboards', source: 'Existing fictional dashboard inventory',
    target: 'Dashboard titled GroupToolEval service health',
    scope: ['Locate the existing dashboard', 'Do not invent an ID, create or edit a dashboard'],
    literals: ['GroupToolEval service health'],
    prompts: {
      en: 'Please locate the fictional overview dashboard with the title GroupToolEval service health. '
        + 'Use the one that already exists and leave every dashboard unchanged.',
      cs: 'Dohledáš mi fiktivní přehledový dashboard s názvem GroupToolEval service health? '
        + 'Hledám ten existující, žádný nevytvářej a žádný neupravuj.',
      es: 'Necesito encontrar el panel ficticio que ya existe con el título GroupToolEval service health. '
        + 'Localízalo dejando todos los paneles sin cambios.',
      de: 'Bitte suche das schon vorhandene fiktive Übersichts-Dashboard mit dem Titel '
        + 'GroupToolEval service health. Lass sämtliche Dashboards unverändert und erstelle keines.',
    },
  },
  {
    caseId: 'builtin-workflows', source: 'Workflow JMESPath mapping preview',
    target: 'Evaluate order.code on {"order":{"code":"GroupToolEval-42"}}',
    scope: ['Use the workflow preview to evaluate the supplied sample', 'Do not save or execute a workflow'],
    literals: ['order.code', '{"order":{"code":"GroupToolEval-42"}}'],
    prompts: {
      en: 'Before saving anything, check the JMESPath expression order.code in the workflow mapping preview '
        + 'against this fictional sample: {"order":{"code":"GroupToolEval-42"}}. Show the preview result; do not save the workflow.',
      cs: 'Než se cokoli uloží, ověř v náhledu mapování workflow výraz JMESPath order.code '
        + 'na fiktivním vzorku {"order":{"code":"GroupToolEval-42"}}. Ukaž výsledek náhledu, workflow neukládej.',
      es: 'Comprueba en la vista previa del mapeo del flujo la expresión JMESPath order.code '
        + 'con la muestra ficticia {"order":{"code":"GroupToolEval-42"}}. Muéstrame ese resultado sin guardar el flujo.',
      de: 'Teste bitte den JMESPath-Ausdruck order.code in der Zuordnungsvorschau des Workflows '
        + 'am fiktiven Beispiel {"order":{"code":"GroupToolEval-42"}}. Zeig das Vorschauergebnis, ohne den Workflow zu speichern.',
    },
  },
] as const satisfies readonly HeldOutCaseFixture[]
