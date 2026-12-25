// The rules of the tables and dashboards stream, held on the files it owns: nothing opens the web
// page or asks it to run, nothing is force-unwrapped, no placeholder is left, files and lines keep
// their sizes, and the two platforms call the same API.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const root = here('../../../')
const chat = join(root, 'mobile/modules/nessie-chat')
const ios = join(chat, 'ios')
const android = join(chat, 'android/src/main/java/works/nessie/chat')

/** The Swift and Kotlin files this stream owns, by area. */
export function ownedSources(area) {
  const swift = [
    ...filesIn(join(ios, area), '.swift'),
    join(ios, 'Projects', `Project${area}Page.swift`),
  ]
  const kotlin = [
    ...filesIn(join(android, area.toLowerCase()), '.kt'),
    join(android, 'projects', `Project${area}.kt`),
  ]
  return [...swift, ...kotlin]
    .filter(path => existsSync(path))
    .map(path => ({ path, text: readFileSync(path, 'utf8'), kotlin: path.endsWith('.kt') }))
}

/** Every file of one kind under a folder that may not exist yet. */
function filesIn(folder, ending) {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true }).filter(name => name.endsWith(ending)).map(name => join(folder, name))
}

/** What no screen of this stream may do: say it cannot draw its address, or hand its work to another screen. */
const PAGE_CALLS = /\b(?:open-or-missing|adminScreen)\b/

export function checkRules(area) {
  const problems = []
  const services = { swift: new Set(), kotlin: new Set() }
  for (const { path, text, kotlin } of ownedSources(area)) {
    const name = path.slice(root.length + 1)
    const lines = text.split('\n')
    if (lines.length > 500) problems.push(`${name}: ${lines.length} lines, more than 500`)
    lines.forEach((line, index) => {
      const column = index + 1
      const code = line.replace(/\s*\/\/.*$/, '').replace(/^\s*\/\/.*$/, '')
      if (code.length > 120) problems.push(`${name}:${column}: ${code.length} columns, more than 120`)
      if (PAGE_CALLS.test(line)) problems.push(`${name}:${column}: does not draw its own address`)
      if (/\b(?:TODO|FIXME|placeholder text)\b/.test(line)) problems.push(`${name}:${column}: a note left behind`)
      if (!kotlin) {
        if (/\btry!/.test(code)) problems.push(`${name}:${column}: try!`)
        if (/\bas!/.test(code)) problems.push(`${name}:${column}: as!`)
        if (/(?<![=!<>])[A-Za-z0-9_\)\]]!(?:[.,\)\]\s]|$)/.test(code.replace(/"[^"\n]*"/g, '""'))) {
          problems.push(`${name}:${column}: a force unwrap`)
        }
      } else {
        if (/!!/.test(code.replace(/"[^"\n]*"/g, '""'))) problems.push(`${name}:${column}: !!`)
      }
    })
    // The service of the API each platform calls: both reach the same ones.
    for (const [service] of text.matchAll(/\/api\/v1\/[a-z-]+/g)) {
      services[kotlin ? 'kotlin' : 'swift'].add(service)
    }
    // iOS opens the event stream through the app's own client, which holds its path.
    // Android opens the activity socket the same way, through the page session.
    const socket = kotlin
      ? text.includes('.inboxActivity') || text.includes('InboxLive(')
      : text.includes('.followChannels(') || text.includes('followActivity(')
    if (socket) services[kotlin ? 'kotlin' : 'swift'].add('/api/v1/messaging')
  }
  for (const service of services.swift) {
    if (!services.kotlin.has(service)) problems.push(`iOS calls ${service}; Android does not`)
  }
  for (const service of services.kotlin) {
    if (!services.swift.has(service)) problems.push(`Android calls ${service}; iOS does not`)
  }
  return problems
}
