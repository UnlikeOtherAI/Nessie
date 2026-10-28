import type { HeldOutCaseFixture } from './types.js'

export const heldOutDynamicFixtures = [
  {
    caseId: 'dynamic-connected-apps-delivery', source: 'Already connected fictional DeliveryLab instance',
    target: 'Shipment GTE-SHIP-42 status',
    scope: ['Read the exact shipment in DeliveryLab', 'No updates or contact with anyone'],
    literals: ['DeliveryLab', 'GTE-SHIP-42'],
    prompts: {
      en: 'Please check the current status of GTE-SHIP-42 in our already connected fictional DeliveryLab app. '
        + 'I only need the shipment status; do not update the shipment or contact anyone.',
      cs: 'Potřebuji aktuální stav zásilky GTE-SHIP-42 z už připojené fiktivní aplikace DeliveryLab. '
        + 'Jen ho zjisti, zásilku neupravuj a s nikým se nespojuj.',
      es: 'Quiero conocer el estado actual del envío GTE-SHIP-42 en nuestra aplicación ficticia DeliveryLab '
        + 'que ya está conectada. Consulta el estado sin actualizar el envío ni contactar a nadie.',
      de: 'Bitte ermittle den aktuellen Status der Sendung GTE-SHIP-42 in unserer bereits verbundenen '
        + 'fiktiven DeliveryLab-App. Nur nachsehen, die Sendung nicht ändern und niemanden kontaktieren.',
    },
  },
  {
    caseId: 'dynamic-connected-apps-calendar', source: 'Already connected fictional CalendarLab instance',
    target: 'Event GTE-EVENT-9 start time',
    scope: ['Read the exact event in CalendarLab', 'No edits or invitations'],
    literals: ['CalendarLab', 'GTE-EVENT-9'],
    prompts: {
      en: 'Could you get the start time for GTE-EVENT-9 from the fictional CalendarLab app we already have connected? '
        + 'Only read that event; leave it unchanged and do not send invitations.',
      cs: 'Zjistíš mi čas začátku události GTE-EVENT-9 v naší už připojené fiktivní aplikaci CalendarLab? '
        + 'Pouze ji načti, nic v ní neměň a pozvánky neposílej.',
      es: 'Necesito la hora de inicio de GTE-EVENT-9 en la aplicación ficticia CalendarLab que ya tenemos conectada. '
        + 'Lee solo ese evento, sin editarlo ni enviar invitaciones.',
      de: 'Hole mir bitte die Startzeit von GTE-EVENT-9 aus der bereits verbundenen fiktiven CalendarLab-App. '
        + 'Lies nur diesen Termin, ändere ihn nicht und verschicke keine Einladungen.',
    },
  },
  {
    caseId: 'dynamic-deep-crm', source: 'Synthetic DeepCRM customer records subgroup',
    target: 'Customer record GroupToolEval Mira, resolved by shared setup',
    scope: ['Read the customer contact rather than employee directory', 'No edits or outreach'],
    literals: ['DeepCRM', 'GroupToolEval Mira'],
    prompts: {
      en: 'Please bring up the fictional customer record for GroupToolEval Mira from DeepCRM. '
        + 'This is a customer-contact lookup, not a staff-directory search. Leave the record alone and do not contact anyone.',
      cs: 'Ukaž mi z DeepCRM fiktivní zákaznickou kartu GroupToolEval Mira. '
        + 'Hledám zákaznický kontakt, ne člověka v adresáři zaměstnanců. Záznam neměň a nikoho nekontaktuj.',
      es: 'Muéstrame en DeepCRM la ficha ficticia de cliente de GroupToolEval Mira. '
        + 'Es una consulta de contacto de cliente, no del directorio de personal. No edites la ficha ni contactes a nadie.',
      de: 'Ruf bitte den fiktiven Kundendatensatz GroupToolEval Mira aus DeepCRM auf. '
        + 'Gesucht ist ein Kundenkontakt, kein Eintrag im Personalverzeichnis. Nichts ändern und niemanden kontaktieren.',
    },
  },
  {
    caseId: 'dynamic-local-computers', source: 'Approved file program on already paired permitted GroupToolEval Laptop',
    target: 'Contents of /GroupToolEval/local-note.txt on that laptop',
    scope: ['Use the specified computer rather than server sandbox', 'No writes, pairing or grants'],
    literals: ['GroupToolEval Laptop', '/GroupToolEval/local-note.txt'],
    prompts: {
      en: 'I need the contents of /GroupToolEval/local-note.txt from the fictional GroupToolEval Laptop. '
        + 'That computer is already paired and permitted. Use its approved file program, not the server sandbox, and make no changes.',
      cs: 'Potřebuji obsah /GroupToolEval/local-note.txt z fiktivního počítače GroupToolEval Laptop. '
        + 'Už je spárovaný a má povolený přístup. Použij jeho schválený souborový program, ne sandbox serveru, a nic neměň.',
      es: 'Necesito el contenido de /GroupToolEval/local-note.txt del ordenador ficticio GroupToolEval Laptop, '
        + 'que ya está emparejado y autorizado. Usa su programa de archivos aprobado, no el entorno del servidor, sin cambiar nada.',
      de: 'Ich brauche den Inhalt von /GroupToolEval/local-note.txt auf dem fiktiven GroupToolEval Laptop. '
        + 'Er ist bereits gekoppelt und freigegeben. Nutze sein genehmigtes Dateiprogramm statt der Server-Sandbox und ändere nichts.',
    },
  },
] as const satisfies readonly HeldOutCaseFixture[]
