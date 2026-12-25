// Rebuild the native table from the same words as the web pages. A row that the table already has stays: its words
// come from the web when the web has them, and remain as written when only the apps say them.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const locales = fileURLToPath(new URL('../../../../admin/src/i18n/locales/', import.meta.url))
const ios = fileURLToPath(new URL('../ios/', import.meta.url))
const source = readdirSync(ios).filter(name => /^ClientsNewsletter.*\.swift$/.test(name))
  .map(name => readFileSync(resolve(ios, name), 'utf8')).join('\n')
const literalKeys = new Set([...source.matchAll(/"([a-zA-Z0-9.]+)"/g)].map(match => match[1]))
const groups = ['status', 'outcomes', 'reasons', 'home.filters', 'home.titles', 'forms.status', 'forms.blocked',
  'forms.tabs', 'forms.setup.look.styles', 'forms.signups.states', 'forms.signups.filters', 'forms.signups.flags',
  'forms.signups.blocked', 'recipients.filters', 'performance.range', 'builder.fields', 'builder.choices',
  'builder.blocks', 'builder.placeholders', 'builder.style', 'builder.richText', 'builder.pictures.slots',
  'recipients.bounce', 'recipients.scope', 'recipients.failures', 'settings.subscriberAlerts', 'settings.challenge.providers', 'report.paused',
  'designs.industries', 'designs.categories', 'designs.brand.places', 'layouts.names', 'templates.names', 'templates.copy', 'skipped', 'setup.steps']
const file = resolve(ios, 'ClientsNewsletter.xcstrings')
const present = JSON.parse(readFileSync(file, 'utf8')).strings
const strings = {}
const unconfirmed = { 'en-US': '{{count}} without confirmed consent', 'en-GB': '{{count}} without confirmed consent',
  cs: 'Bez potvrzeného souhlasu: {{count}}', de: 'Ohne bestätigte Einwilligung: {{count}}',
  es: 'Sin consentimiento confirmado: {{count}}', fr: 'Sans consentement confirmé : {{count}}', it: 'Senza consenso confermato: {{count}}' }
for (const lang of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it', 'en']) {
  const tag = lang === 'en' ? 'en-GB' : lang
  const read = name => JSON.parse(readFileSync(resolve(locales, tag, name + '.json'), 'utf8'))
  function add(key, value) {
    const row = strings[key] ??= { extractionState: 'manual', localizations: {} }
    row.localizations[lang] = { stringUnit: { state: 'translated', value } }
  }
  function flatten(node, path = '') {
    for (const [part, value] of Object.entries(node)) {
      const key = path ? path + '.' + part : part
      if (typeof value !== 'string') { flatten(value, key); continue }
      const base = key.replace(/_(one|few|other|many|zero|two)$/, '')
      if (present[key] || literalKeys.has(base) || groups.some(group => key.startsWith(group + '.'))
          || ['report.typical', 'report.above', 'report.below', 'table.opened', 'table.clicked'].includes(key)
          || /^(send|duplicate|resend|schedule|resume)\.(confirm|title)$/.test(base)
          || ['forms.signups.empty', 'forms.signups.search', 'forms.signups.filterLabel',
            'recipients.empty', 'recipients.opens', 'recipients.clicks', 'recipients.search', 'recipients.filterLabel', 'layouts.copy.caption', 'layouts.copy.itemHeading'].includes(key)) {
        add(key, value)
      }
    }
  }
  flatten(read('commsNewsletter'))
  add('native.save', read('common').save)
  add('native.languageCode', tag)
  // The web's designer only says that it did not answer; the apps also say why when credits are the reason.
  add('builder.designer.budgetExceeded', read('inbox').alertRow.billingAttention.credits_exhausted)
  const extra = {
    'en-GB': ['Save changes before leaving?', 'Discard changes', 'Choose a PNG, JPEG, GIF or WebP image of up to 25 MiB.'],
    'en-US': ['Save changes before leaving?', 'Discard changes', 'Choose a PNG, JPEG, GIF, or WebP image of up to 25 MiB.'],
    cs: ['Uložit změny před odchodem?', 'Zahodit změny', 'Vyberte obrázek PNG, JPEG, GIF nebo WebP o velikosti nejvýše 25 MiB.'],
    de: ['Änderungen vor dem Verlassen speichern?', 'Änderungen verwerfen', 'Wähle ein PNG-, JPEG-, GIF- oder WebP-Bild mit höchstens 25 MiB.'],
    es: ['¿Guardar los cambios antes de salir?', 'Descartar cambios', 'Elige una imagen PNG, JPEG, GIF o WebP de hasta 25 MiB.'],
    fr: ['Enregistrer les modifications avant de quitter ?', 'Abandonner les modifications', 'Choisissez une image PNG, JPEG, GIF ou WebP de 25 Mio maximum.'],
    it: ['Salvare le modifiche prima di uscire?', 'Ignora modifiche', 'Scegli un’immagine PNG, JPEG, GIF o WebP fino a 25 MiB.'],
  }[tag]
  for (const [i, key] of ['unsaved', 'discard', 'pictureLimit'].entries()) add('native.' + key, extra[i])
  // The apps' canvas has a + above and below the chosen block, and moves a block into its neighbour without a drag.
  const place = {
    'en-GB': ['Add a block above', 'Add a block below', 'Move into {{block}} above', 'Move into {{block}} below'],
    'en-US': ['Add a block above', 'Add a block below', 'Move into {{block}} above', 'Move into {{block}} below'],
    cs: ['Přidat blok nad', 'Přidat blok pod', 'Přesunout do bloku výše: {{block}}', 'Přesunout do bloku níže: {{block}}'],
    de: ['Block darüber hinzufügen', 'Block darunter hinzufügen', 'In den Block darüber verschieben: {{block}}', 'In den Block darunter verschieben: {{block}}'],
    es: ['Añadir un bloque encima', 'Añadir un bloque debajo', 'Mover al bloque de arriba: {{block}}', 'Mover al bloque de abajo: {{block}}'],
    fr: ['Ajouter un bloc au-dessus', 'Ajouter un bloc en dessous', 'Déplacer dans le bloc du dessus : {{block}}', 'Déplacer dans le bloc du dessous : {{block}}'],
    it: ['Aggiungi un blocco sopra', 'Aggiungi un blocco sotto', 'Sposta nel blocco sopra: {{block}}', 'Sposta nel blocco sotto: {{block}}'],
  }[tag]
  for (const [i, key] of ['addAbove', 'addBelow', 'moveIntoAbove', 'moveIntoBelow'].entries()) add('native.' + key, place[i])
  const status = {
    'en-GB': ['Check campaign status', 'The campaign status could not be confirmed. Check it before continuing.'],
    'en-US': ['Check campaign status', 'The campaign status could not be confirmed. Check it before continuing.'],
    cs: ['Zkontrolovat stav kampaně', 'Stav kampaně se nepodařilo ověřit. Před pokračováním ho zkontrolujte.'],
    de: ['Kampagnenstatus prüfen', 'Der Kampagnenstatus konnte nicht bestätigt werden. Prüfe ihn, bevor du fortfährst.'],
    es: ['Comprobar el estado de la campaña', 'No se pudo confirmar el estado de la campaña. Compruébalo antes de continuar.'],
    fr: ['Vérifier l’état de la campagne', 'L’état de la campagne n’a pas pu être confirmé. Vérifiez-le avant de continuer.'],
    it: ['Verifica lo stato della campagna', 'Non è stato possibile confermare lo stato della campagna. Verificalo prima di continuare.'],
  }[tag]
  add('native.checkStatus', status[0])
  add('native.statusUnknown', status[1])
  add('skipped.notConfirmed', unconfirmed[tag])
}
// A category used by one language (e.g. Czech "few") still resolves if the
// language changes while a sheet is open.
for (const [key, row] of Object.entries(strings)) {
  const base = key.replace(/_(one|few|other|many|zero|two)$/, '')
  if (base === key || !strings[base]) continue
  for (const lang of Object.keys(strings[base].localizations)) {
    row.localizations[lang] ??= strings[base + '_other']?.localizations[lang] ?? strings[base].localizations[lang]
  }
}
for (const [key, row] of Object.entries(present)) strings[key] ??= row
const lines = Object.keys(strings).sort().map(key => '    ' + JSON.stringify(key) + ': ' + JSON.stringify(strings[key]))
const contents = '{\n  "sourceLanguage": "en",\n  "strings": {\n' + lines.join(',\n') + '\n  },\n  "version": "1.0"\n}\n'
if (process.argv.includes('--check')) {
  if (readFileSync(file,'utf8').replaceAll('\r\n','\n') !== contents) throw new Error('Stale newsletter strings: ' + file)
} else { writeFileSync(file, contents) }
