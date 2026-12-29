// Checks on the native Projects ticket screens that need no app build:
//   1. on any machine: the words both platforms name are in a catalogue, in all eight languages;
//      the ticket code hands nothing to a page, and keeps the file and line limits;
//   2. on a Mac: the ticket's calendar arithmetic and epic pages. `ios-module/run.mjs` compiles the
//      screens. `PROJECTS_NATIVE_PORTABLE_ONLY=1` runs the first part alone, where no compiler is.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const ios = fileURLToPath(new URL('../../modules/nessie-chat/ios/', import.meta.url))
const androidRoot = new URL('../../modules/nessie-chat/android/src/main/java/works/nessie/chat/', import.meta.url)
const android = fileURLToPath(androidRoot)
const LANGUAGE = ['en', 'en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']
const COLOURS = [
  'grey', 'red', 'orange', 'amber', 'yellow', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink', 'brown',
]
// Each ticket section as both platforms name its file: [what is on iOS, what is on Android].
const SECTIONS = [
  ['TicketAttachments', 'TicketAttachments'], ['TicketChecklist', 'TicketChecklist'],
  ['TicketComments', 'TicketComments'], ['TicketActivity', 'TicketActivity'], ['TicketEvals', 'TicketEvals'],
  ['TicketEvalEditor', 'TicketEvalEditor'], ['TicketChoiceFields', 'TicketFields'],
  ['TicketLabelField', 'TicketFields'], ['TicketCustomFields', 'TicketCustomFields'],
  ['TicketEpicChildren', 'TicketEpicChildren'], ['TicketAttachmentPreview', 'TicketAttachments'],
  ['TicketSearchSheet', 'TicketParts'], ['ProjectTicketSheet', 'TicketLive'],
]
const CALLS = [
  // [table, call, whether the call picks a plural form]
  ['Tickets', /\btickets?(?:Text)?\(\s*"([^"$\\]+)"/g, false],
  ['Tickets', /\btickets?Count\(\s*"([^"$\\]+)"/g, true],
  ['Projects', /\bprojectsText\(\s*"([^"\\]+)"/g, false],
  ['Projects', /\bprojectsCount\(\s*"([^"\\]+)"/g, true],
  ['Projects', /\bproj\(\s*"([^"$\\]+)"/g, false],
  ['Projects', /\bprojCount\(\s*"([^"$\\]+)"/g, true],
]
const FORMS = ['_one', '_few', '_other']

const swift = readdirSync(join(ios, 'Projects/Tickets')).filter(name => name.endsWith('.swift'))
  .map(name => join(ios, 'Projects/Tickets', name)).concat(join(ios, 'Projects/ProjectTicketSheet.swift'))
const kotlin = readdirSync(join(android, 'projects/tickets')).filter(name => name.endsWith('.kt'))
  .map(name => join(android, 'projects/tickets', name)).concat(join(android, 'projects/ProjectTicketSheet.kt'))

/** Every text of a locale file with its full key. */
const leaves = (words, key) => typeof words === 'string'
  ? [[key, words]] : Object.entries(words).flatMap(([name, inner]) => leaves(inner, `${key}.${name}`))

/** The catalogues, complete in every language, and holding every key the code names. */
function words() {
  const tables = {
    Projects: JSON.parse(readFileSync(join(ios, 'Projects.xcstrings'), 'utf8')).strings,
    Tickets: JSON.parse(readFileSync(join(ios, 'Tickets.xcstrings'), 'utf8')).strings,
  }
  const problems = []
  for (const [table, entries] of Object.entries(tables)) {
    for (const [key, entry] of Object.entries(entries)) {
      for (const language of LANGUAGE) {
        if (!entry.localizations?.[language]?.stringUnit?.value) {
          problems.push(`${table}.xcstrings: "${key}" has no ${language}`)
        }
      }
    }
  }
  // A narrow intersection can be empty even when each filter has matches.
  for (const [address, page] of [
    [join(ios, 'Projects/Tickets/TicketBoardModel.swift'), join(ios, 'Projects/ProjectBoardPage.swift')],
    [join(android, 'projects/tickets/TicketBoardModel.kt'), join(android, 'projects/ProjectBoardEmpty.kt')],
  ]) {
    const model = readFileSync(address, 'utf8')
    if (!readFileSync(page, 'utf8').includes('address.filterEmptyKey')) {
      problems.push(`${page}: use the active filters to explain an empty board`)
    }
    for (const key of ['board.noCardsForFilters', 'board.noUntypedCards', 'board.noUnassignedCards',
      'board.noCardsForAssignee', 'boardTypeFilter.noCards']) {
      if (!model.includes(`"${key}"`) || !tables.Projects[key]) problems.push(`${address}: missing ${key}`)
    }
  }
  // The words of a code review are the website's own, which are the ones that get corrected.
  for (const language of LANGUAGE.filter(each => each !== 'en')) {
    const file = new URL(`../../../admin/src/i18n/locales/${language}/deepTest.json`, import.meta.url)
    for (const [key, words] of leaves(JSON.parse(readFileSync(file, 'utf8')), 'deepTest')) {
      const here = tables.Projects[key]?.localizations[language]?.stringUnit?.value
      if (here && here !== words) problems.push(`Projects.xcstrings: "${key}" is not the website's in ${language}`)
    }
  }
  // A key built from a code the server sends is checked by its prefix, since the code is unknown until it arrives.
  for (const prefix of ['common.activity.change.moved.fromTo', 'common.activity.change.labels.added',
    'triggers.ticket.workUi.goalHeadline']) {
    if (!tables.Tickets[prefix]) problems.push(`Tickets.xcstrings: no "${prefix}"`)
  }
  for (const colour of COLOURS) {
    if (!tables.Tickets[`common.colourNames.${colour}`]) problems.push(`Tickets.xcstrings: no name for ${colour}`)
  }
  for (const file of [...swift, ...kotlin]) {
    const text = readFileSync(file, 'utf8')
    for (const [table, call, plural] of CALLS) {
      for (const [, key] of text.matchAll(call)) {
        for (const form of plural ? FORMS : ['']) {
          // A key the code finishes at run time is checked by what it starts with, when it gets there.
          if (key.endsWith('.')) continue
          if (!tables[table][key + form]) {
            problems.push(`${file.split('/').pop()}: "${key + form}" is not in ${table}.xcstrings`)
          }
        }
      }
    }
  }
  return problems
}

/** The code hands nothing to a page, leaves no note, and keeps the limits of a file. */
function sources() {
  const problems = []
  for (const file of [...swift, ...kotlin]) {
    const text = readFileSync(file, 'utf8')
    const name = file.split('/').pop()
    const code = text.replace(/"[^"\n]*"/g, '""').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '')
    if (/\b(open-or-missing|adminScreen)\b/.test(text)) problems.push(`${name}: does not draw its own address`)
    if (/\bTODO\b|\bFIXME\b/.test(text)) problems.push(`${name}: leaves a note behind`)
    // CreateTicketInputSchema discards these values. A draft must never accept them,
    // even when the project has columns and custom fields for saved tickets.
    if (/\bsetDraft\("(columnId|fieldValues)"/.test(text)) {
      problems.push(`${name}: drafts a value only supported on existing tickets`)
    }
    if (file.endsWith('TicketStoreWrites.swift') || file.endsWith('TicketChanges.kt')) {
      const create = file.endsWith('.swift')
        ? text.match(/func mergeDraft\([\s\S]*?\n  }/)?.[0]
        : text.match(/fun TicketStore\.saveText\([\s\S]*?\n}/)?.[0]
      if (!create || /"(columnId|fieldValues)"/.test(create)) {
        problems.push(`${name}: check the ticket create payload against CreateTicketInputSchema`)
      }
    }
    const lines = text.split('\n')
    if (lines.length > 500) problems.push(`${name}: ${lines.length} lines`)
    lines.forEach((line, index) => {
      if (line.length > 120) problems.push(`${name}:${index + 1}: ${line.length} columns`)
    })
    // Nothing is forced: a missing value is read with `if let` or `?:`, never unwrapped.
    if (file.endsWith('.swift') && /[\w)\]]!(?!=)/.test(code)) problems.push(`${name}: force unwraps`)
    if (file.endsWith('.kt') && /!!/.test(code)) problems.push(`${name}: force unwraps`)
  }
  // The first page and a continuation have separate retry paths.
  const epicReads = [
    [join(ios, 'Projects/Tickets/TicketEpicChildren.swift'), /\.task\(id: \[store\.revision, retries\]\)/,
      /paging = \.failed\(/],
    [join(android, 'projects/tickets/TicketEpicChildren.kt'), /LaunchedEffect\(epic\.id, store\.revision, retries\)/,
      /paging = NessiePagingState\.Failed\(/],
  ]
  for (const [file, reload, pageFailure] of epicReads) {
    const source = readFileSync(file, 'utf8')
    if (!reload.test(source) || !pageFailure.test(source)) {
      problems.push(`${file}: Retry must restart the failed epic read, including later pages`)
    }
    if (!source.includes('TicketBoardModel.isArchived(epic)')) {
      problems.push(`${file}: a closed epic cannot take new or existing tickets`)
    }
    for (const part of ['epicChildrenMoveUp', 'epicChildrenMoveDown', 'TicketBoardMove.child(', 'loadedPages']) {
      if (!source.includes(part)) problems.push(`${file}: missing epic ticket reorder support for ${part}`)
    }
  }
  // The project list separates restore rights from the read-only state of an archive.
  for (const file of [join(ios, 'Projects/ProjectsMenuPage.swift'), join(android, 'projects/ProjectsMenu.kt')]) {
    const source = readFileSync(file, 'utf8')
    if (!source.includes('"viewerCanManageArchive"') || !source.includes('"shell.projects.restore"')
      || !source.includes('"shell.projects.archive"')) problems.push(`${file}: gate archive actions by project access`)
  }
  // Epic and dependency pickers must withdraw the prior rows before the next read settles.
  const searches = [
    [join(ios, 'Projects/Tickets/TicketSearchSheet.swift'), join(ios, 'Projects/ProjectTicketDependencies.swift'),
      /completed == input \? phase : \.loading/, /Search\(filter: filter, text: text, retries: retries, includeColumn: includeColumn\)/,
      /if input\.includeColumn .*&includeColumn=true/],
    [join(android, 'projects/tickets/TicketParts.kt'), join(android, 'projects/ProjectTicketDependencies.kt'),
      /found by remember\(filter, text, retries, includeColumn\)/, /LaunchedEffect\(filter, text, retries, includeColumn\)/,
      /if \(includeColumn\) appendQueryParameter\("includeColumn", "true"\)/],
  ]
  for (const [file, dependency, current, request, includeColumn] of searches) {
    const source = readFileSync(file, 'utf8')
    const links = readFileSync(dependency, 'utf8')
    if (!current.test(source) || !request.test(source) || !links.includes('TicketSearchRows(')) {
      problems.push(`${file}: only the current search may offer tickets to pick`)
    }
    if (!includeColumn.test(source) || !/includeColumn(: | = )true/.test(links)
        || links.match(/dependencyColumnLabel\(ticket\)/g)?.length !== 2) {
      problems.push(`${dependency}: show the same board column before and after linking a ticket`)
    }
    if (!source.includes('selectingEpic && TicketBoardModel.isArchived(ticket)')
        || !source.includes('"taskHierarchy.parentClosed"')) {
      problems.push(`${file}: explain unavailable parents without hiding them from other ticket searches`)
    }
  }
  // An existing goal has its own read. Retry must not activate work or suggest amending it in chat.
  for (const [file, retry] of [
    [join(ios, 'Projects/Tickets/TicketWork.swift'), /\{\s*Task\s*\{\s*await load\(\)/],
    [join(android, 'projects/tickets/TicketWork.kt'), /\{\s*retries\+\+/],
  ]) {
    const source = readFileSync(file, 'utf8')
    const afterError = source.split('"specialistTeams.goal.loadFailed"')[1]?.split('}')[0] ?? ''
    if (!retry.test(afterError) || source.includes('specialistTeams.goal.amendHint')) {
      problems.push(`${file}: retry the ticket goal read and keep the conversation hint off tickets`)
    }
  }
  for (const file of [join(ios, 'Projects/Tickets/TicketWorkWords.swift'),
    join(android, 'projects/tickets/TicketWorkWords.kt')]) {
    const headline = readFileSync(file, 'utf8').split(/\bfunc? headline\(/)[1]
    if (!headline || !/"goalEnabled"[^\n]+"active"[\s\S]*?"goalHeadline"/.test(headline)) {
      problems.push(`${file}: the goal owns its state while ticket work is active`)
    }
  }
  // Both platforms change together: every ticket section on one is on the other.
  for (const [onIOS, onAndroid] of SECTIONS) {
    if (!swift.some(file => file.endsWith(`${onIOS}.swift`))) problems.push(`iOS draws no ${onIOS}`)
    if (!kotlin.some(file => file.endsWith(`${onAndroid}.kt`))) problems.push(`Android draws no ${onAndroid}`)
  }
  for (const name of ['ProjectTicketSheet', 'ProjectTicketDocuments', 'TicketStore']) {
    if (!swift.some(file => file.endsWith(`${name}.swift`))) problems.push(`iOS has no ${name}`)
    if (!kotlin.some(file => file.endsWith(`${name}.kt`))) problems.push(`Android has no ${name}`)
  }
  return problems
}

/** The calendar arithmetic of a deadline and the tickets in an epic. */
function swiftChecks(dir) {
  const day = join(dir, 'ticket-day')
  execFileSync('swiftc', ['-swift-version', '5', join(ios, 'ChatWire.swift'),
    join(ios, 'Projects/Tickets/TicketEpicPages.swift'),
    join(ios, 'Projects/Tickets/TicketStrings.swift'), here('DayStubs.swift'), here('main.swift'), '-o', day],
  { stdio: 'inherit' })
  execFileSync(day, [], { stdio: 'inherit', env: { ...process.env, TZ: 'Pacific/Auckland' } })
}

const problems = words().concat(sources())
if (problems.length) {
  for (const problem of problems) console.error(problem)
  throw new Error(`native Projects ticket: ${problems.length} problems`)
}
console.log('native Projects ticket: words, sources and parity check out')

if (process.env.PROJECTS_NATIVE_PORTABLE_ONLY || process.platform !== 'darwin' || !existsSync('/usr/bin/swiftc')) {
  console.log('Swift checks need a Mac with Xcode: skipped here')
} else {
  const dir = mkdtempSync(join(tmpdir(), 'projects-native-'))
  try {
    swiftChecks(dir)
    console.log('native Projects ticket: day arithmetic and Swift screens check out')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
