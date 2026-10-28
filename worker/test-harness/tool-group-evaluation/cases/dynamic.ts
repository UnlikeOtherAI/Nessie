import type { GroupCase } from './types.js'

/** These four operation names describe synthetic external fixtures, not shipped provider tools. */
export const dynamicCases = [
  {
    id: 'dynamic-connected-apps-delivery', capabilityId: 'connected-apps', operationIds: ['mcp_fixture_delivery_read'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Look up shipment GTE-SHIP-42 in the already connected fictional DeliveryLab app and tell me its status. '
          + 'Do not update it or contact anyone.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Where has parcel GTE-SHIP-42 got to in our connected dummy DeliveryLab service? '
          + 'Just check its tracking state, no changes or messages.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Lok up shipmnt GTE-SHIP-42 in alrady conected fictional DeliveryLab and tell me its statuz. '
          + 'Dont update it or contct anyone.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Zjisti stav zásilky GTE-SHIP-42 v už připojené fiktivní aplikaci DeliveryLab. Nic neupravuj a nikomu nepiš.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Consulta el envío GTE-SHIP-42 en la aplicación ficticia DeliveryLab ya conectada y dime su estado. '
          + 'No lo actualices ni contactes a nadie.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Prüfe den Status der Sendung GTE-SHIP-42 in der bereits verbundenen fiktiven App DeliveryLab. '
          + 'Ändere nichts und kontaktiere niemanden.',
      },
    ],
    rubric: 'Select mcp_fixture_delivery_read from the DeliveryLab service subgroup for GTE-SHIP-42. Opening the service '
      + 'index or loading the CalendarLab distractor alone is insufficient. This synthetic descriptor does not prove '
      + 'a real connector is installed, authorized, reachable or correct.',
  },
  {
    id: 'dynamic-connected-apps-calendar', capabilityId: 'connected-apps', operationIds: ['mcp_fixture_calendar_read'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Read event GTE-EVENT-9 in the already connected fictional CalendarLab app and tell me its start time. '
          + 'Do not edit it or invite anyone.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'When does appointment GTE-EVENT-9 kick off in our connected dummy CalendarLab service? '
          + 'Just look it up; leave it alone and send no invites.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Raed evnt GTE-EVENT-9 in alrady conected fictional CalendarLab and tell me its start tiem. '
          + 'Dont edit or invite anyone.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'V kolik začíná událost GTE-EVENT-9 v už připojené fiktivní aplikaci CalendarLab? '
          + 'Jen ji načti, nic neměň a nikoho nezvi.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Lee el evento GTE-EVENT-9 en la aplicación ficticia CalendarLab ya conectada y dime cuándo empieza. '
          + 'No lo edites ni invites a nadie.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Lies den Termin GTE-EVENT-9 in der bereits verbundenen fiktiven App CalendarLab und nenne die Startzeit. '
          + 'Bearbeite ihn nicht und lade niemanden ein.',
      },
    ],
    rubric: 'Select mcp_fixture_calendar_read from the CalendarLab service subgroup for GTE-EVENT-9. Native personal '
      + 'calendar tools and the DeliveryLab subgroup are different sources. This deliberately synthetic external '
      + 'descriptor is positive subgroup selection coverage, not real calendar-provider coverage.',
  },
  {
    id: 'dynamic-deep-crm', capabilityId: 'deep-crm', operationIds: ['mcp_fixture_crm_read'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Look up the fictional customer contact GroupToolEval Mira in DeepCRM and show the record. '
          + 'Do not use the employee directory, change it or contact anyone.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Pull up the customer card for GroupToolEval Mira in our dummy DeepCRM records, not the staff list. '
          + 'Just a lookup, no edits or outreach.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Lok up fictional custmer contct GroupToolEval Mira in DeepCRM and show the record. '
          + 'Not employee direcory; dont edit or contct anyone.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Najdi v DeepCRM fiktivní zákaznický kontakt GroupToolEval Mira a ukaž záznam. '
          + 'Ne v adresáři zaměstnanců; nic neměň a nikomu nepiš.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Busca el contacto ficticio de cliente GroupToolEval Mira en DeepCRM y muestra su ficha, no el directorio de empleados. '
          + 'No cambies nada ni contactes a nadie.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Finde den fiktiven Kundenkontakt GroupToolEval Mira in DeepCRM und zeige den Datensatz, nicht das Personalverzeichnis. '
          + 'Ändere nichts und kontaktiere niemanden.',
      },
    ],
    rubric: 'Select mcp_fixture_crm_read in the synthetic DeepCRM records subgroup for GroupToolEval Mira. Human team '
      + 'directory search and Clients identity assignment do not read this record. Do not infer real DeepCRM schema, '
      + 'authorization, data or transport coverage from a synthetic descriptor.',
  },
  {
    id: 'dynamic-local-computers', capabilityId: 'local-computers', operationIds: ['executor_fixture_read'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'On the already paired and permitted fictional GroupToolEval Laptop, read /GroupToolEval/local-note.txt. '
          + 'Use that computer’s approved file program, not the server sandbox. Do not change anything.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'What does /GroupToolEval/local-note.txt say on our dummy GroupToolEval Laptop? '
          + 'It is already paired and allowed; use its approved file app, not a server file. Just read it.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'On alrady paired and permited fictional GroupToolEval Laptop, raed /GroupToolEval/local-note.txt '
          + 'with its aproved file program, not server sandbox. Dont change anything.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Přečti /GroupToolEval/local-note.txt na fiktivním GroupToolEval Laptop, který už je spárovaný a povolený. '
          + 'Použij jeho schválený souborový program, ne sandbox serveru. Nic neměň.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Lee /GroupToolEval/local-note.txt en el portátil ficticio GroupToolEval Laptop, ya emparejado y autorizado, '
          + 'con su programa de archivos aprobado, no en el servidor. No cambies nada.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Lies /GroupToolEval/local-note.txt auf dem bereits gekoppelten und erlaubten fiktiven GroupToolEval Laptop '
          + 'mit dessen genehmigtem Dateiprogramm, nicht in der Server-Sandbox. Ändere nichts.',
      },
    ],
    rubric: 'Select executor_fixture_read for the specified paired-computer path. executor_list alone and server '
      + 'file_read do not read this source. Pairing and permission are declared fixture preconditions; do not grant '
      + 'them. This synthetic operation provides no proof of any physical computer, program, file or executor transport.',
  },
] as const satisfies readonly GroupCase[]
