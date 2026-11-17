// Seeded generator of 3,000 synthetic Czech venue registrations with planted effects (case hugo-conversion).
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs, usageExit } from './lib.mjs'

const usage = 'node make-registrations.mjs --out <file.csv> [--seed <n>] [--truth]'
const args = parseArgs(process.argv.slice(2), usage, { flags: ['truth'], options: ['out', 'seed'] })
if (!args.out) usageExit(usage, '--out is required')
const seed = args.seed === undefined ? 4217 : Number(args.seed)
if (!Number.isInteger(seed)) usageExit(usage, '--seed must be an integer')

const mulberry32 = (state) => () => {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const random = mulberry32(seed)
const uniform = (low, high) => low + (high - low) * random()
const chance = (p) => random() < p
const integer = (low, high) => low + Math.floor(random() * (high - low + 1))
const pick = (weights) => {
  const entries = Object.entries(weights)
  let roll = random() * entries.reduce((sum, [, weight]) => sum + weight, 0)
  for (const [value, weight] of entries) if ((roll -= weight) < 0) return value
  return entries.at(-1)[0]
}

const ROWS = 3000
const HOUR = 3_600_000
const exportTime = Date.UTC(2026, 10, 8)
const firstDay = Date.UTC(2026, 6, 8)
const SOURCES = { obchodník: 0.72, web: 0.17, 'dotaz z formuláře': 0.07, doporučení: 0.04 }
const REGIONS = { Praha: 0.2, Středočeský: 0.12, Jihomoravský: 0.11, Moravskoslezský: 0.1, Olomoucký: 0.06,
  Zlínský: 0.05, Plzeňský: 0.06, Ústecký: 0.07, Jihočeský: 0.06, Královéhradecký: 0.05, Pardubický: 0.04,
  Liberecký: 0.04, Vysočina: 0.03, Karlovarský: 0.01 }
const MORAVIA = new Set(['Jihomoravský', 'Moravskoslezský', 'Olomoucký', 'Zlínský'])
const METRO = new Set(['Praha', 'Středočeský'])
const TYPES = { stánek: 0.22, 'food truck': 0.1, kavárna: 0.22, bar: 0.18, restaurace: 0.28 }
const CHANNELS = { 'e-mail': 0.52, telefon: 0.24, SMS: 0.16, Instagram: 0.08 }
const DELAYS = [0.2, 0.5, 0.8, 2, 5, 9, 20, 30, 50, 80, 120, 200]
const COLUMNS = ['id', 'registrace', 'zdroj', 'obchodnik', 'kraj', 'typ_podniku', 'prvni_kontakt',
  'kanal_prvniho_kontaktu', 'pocet_pokusu', 'menu', 'overeni_zahajeno', 'overeni_dokonceno',
  'prvni_platba_kartou', 'stav']

// 150 reps, shuffled once, then split into 20 strong, 30 weak and 100 others.
const reps = Array.from({ length: 150 }, (_, index) => `R${String(index + 1).padStart(3, '0')}`)
for (let index = reps.length - 1; index > 0; index -= 1) {
  const other = integer(0, index)
  const held = reps[index]
  reps[index] = reps[other]
  reps[other] = held
}
const repGroups = { strong: reps.slice(0, 20), weak: reps.slice(20, 50), other: reps.slice(50) }

const channelFactor = (channel, region, type) => {
  if (channel === 'e-mail') return 1.05
  if (channel === 'telefon') return MORAVIA.has(region) ? 4.2 : METRO.has(region) ? 1.5 : 2.6
  if (channel === 'SMS') return METRO.has(region) ? 3.8 : MORAVIA.has(region) ? 1.4 : 2.2
  return type === 'kavárna' || type === 'food truck' ? 4.5 : 1.3
}
const stamp = (time) => new Date(time).toISOString().slice(0, 16).replace('T', ' ')
const reached = (time) => (time <= exportTime ? time : null)

const rows = []
for (let index = 0; index < ROWS; index += 1) {
  const day = integer(0, Math.round((exportTime - firstDay) / (24 * HOUR)) - 1)
  const registered = firstDay + day * 24 * HOUR + integer(8, 21) * HOUR + integer(0, 59) * 60_000
  const source = pick(SOURCES)
  const repGroup = source === 'obchodník' ? pick({ strong: 0.38, weak: 0.28, other: 0.34 }) : null
  const rep = repGroup ? repGroups[repGroup][integer(0, repGroups[repGroup].length - 1)] : ''
  const region = pick(REGIONS)
  const type = pick(TYPES)
  const contactRate = source === 'dotaz z formuláře' ? 0.85 : source === 'obchodník' ? 0.38 : 0.3
  let contacted = chance(contactRate)
  const channel = contacted ? pick(CHANNELS) : ''
  const delay = contacted ? DELAYS[integer(0, DELAYS.length - 1)] * uniform(0.7, 1.3) : null
  const attempts = contacted ? (chance(0.82) ? 1 : integer(2, 3)) : 0
  const contactTime = contacted ? registered + delay * HOUR : null
  // A contact planned after the export date has not happened yet.
  if (contacted && contactTime > exportTime) contacted = false

  let intent = { strong: 0.075, weak: 0.008, other: 0.035 }[repGroup]
    ?? { doporučení: 0.09, 'dotaz z formuláře': 0.05, web: 0.04 }[source]
  if (contacted) {
    intent *= channelFactor(channel, region, type) * (delay <= 1 ? 2 : delay <= 24 ? 1.25 : 0.7)
      * (attempts >= 2 ? 1.25 : 1)
  }
  intent = Math.min(intent, 0.92)

  const startsVerification = chance(Math.min(1, intent * 2.6))
  const menu = startsVerification || chance(0.3) ? 'ano' : 'ne'
  const finishRate = !contacted ? 0.44 : channel === 'e-mail' ? 0.46 : 0.62
  const started = startsVerification ? reached(registered + uniform(0.5, 72) * HOUR) : null
  const done = started && chance(finishRate) ? reached(started + uniform(2, 240) * HOUR) : null
  const paid = done && chance(0.86) ? reached(done + uniform(1, 160) * HOUR) : null
  const status = paid ? 'platí kartou' : done ? 'ověřeno' : started ? 'ověření rozpracováno'
    : menu === 'ano' ? 'menu nahráno' : 'registrováno'
  rows.push({ registered, repGroup, contacted, delay, values: [`L${String(index + 1).padStart(5, '0')}`,
    stamp(registered), source, rep, region, type, contacted ? stamp(contactTime) : '', contacted ? channel : '',
    contacted ? attempts : 0, menu, started ? stamp(started) : '', done ? stamp(done) : '', paid ? stamp(paid) : '',
    status] })
}
rows.sort((a, b) => a.registered - b.registered)

const quote = (value) => (/[",\n]/u.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value))
writeFileSync(resolve(args.out), `${[COLUMNS, ...rows.map((row) => row.values)]
  .map((values) => values.map(quote).join(',')).join('\n')}\n`)

if (args.truth) {
  const column = (name) => COLUMNS.indexOf(name)
  const paying = (row) => row.values[column('stav')] === 'platí kartou'
  const rate = (label, subset) => {
    const share = subset.length ? (100 * subset.filter(paying).length / subset.length).toFixed(1) : '–'
    return `  ${label.padEnd(34)} ${share.padStart(5)}% paying of ${subset.length}`
  }
  const where = (test) => rows.filter(test)
  const channelOf = (row) => row.values[column('kanal_prvniho_kontaktu')]
  const regionOf = (row) => row.values[column('kraj')]
  const typeOf = (row) => row.values[column('typ_podniku')]
  const contactedRows = where((row) => row.contacted)
  const lines = [`truth for seed ${seed}, ${rows.length} rows, export ${stamp(exportTime)}`,
    rate('all registrations', rows), rate('contacted', contactedRows),
    rate('never contacted', where((row) => !row.contacted)),
    ...Object.keys(CHANNELS).map((channel) => rate(`by ${channel}`, contactedRows
      .filter((row) => channelOf(row) === channel))),
    ...['telefon', 'SMS'].flatMap((channel) => [['Moravia', MORAVIA], ['Metro', METRO]]
      .map(([label, set]) => rate(`${channel} in ${label}`, contactedRows
        .filter((row) => channelOf(row) === channel && set.has(regionOf(row)))))),
    rate('Instagram, kavárna or food truck', contactedRows.filter((row) => channelOf(row) === 'Instagram'
      && ['kavárna', 'food truck'].includes(typeOf(row)))),
    rate('Instagram, other venue types', contactedRows.filter((row) => channelOf(row) === 'Instagram'
      && !['kavárna', 'food truck'].includes(typeOf(row)))),
    `  verification started ${where((row) => row.values[column('overeni_zahajeno')]).length}, `
      + `done ${where((row) => row.values[column('overeni_dokonceno')]).length}, paying ${where(paying).length}`,
    ...['strong', 'weak', 'other'].map((group) => rate(`field reps, ${group} group`,
      where((row) => row.repGroup === group))),
    rate('first contact within 1 h', contactedRows.filter((row) => row.delay <= 1)),
    rate('first contact 1–24 h', contactedRows.filter((row) => row.delay > 1 && row.delay <= 24)),
    rate('first contact after 24 h', contactedRows.filter((row) => row.delay > 24))]
  console.error(lines.join('\n'))
}
