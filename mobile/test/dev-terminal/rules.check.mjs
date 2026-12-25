// The rules of the Clients and Dev stream, held on the terminal files it owns: no web view,
// no placeholder, files and lines keep their sizes.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const root = here('../../../')
const ios = join(root, 'mobile/modules/nessie-chat/ios')
const android = join(root, 'mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat')

const owned = [
  { path: join(ios, 'DevTerminal.swift'), kotlin: false },
  { path: join(android, 'dev/DevTerminal.kt'), kotlin: true },
]

export function checkRules() {
  const problems = []
  for (const { path, kotlin } of owned) {
    const text = readFileSync(path, 'utf8')
    const lines = text.split('\n')
    if (lines.length > 500) problems.push(`${path}: ${lines.length} lines, over the 500 cap`)
    lines.forEach((line, index) => {
      if (line.length > 120) problems.push(`${path}:${index + 1}: ${line.length} columns, over 120`)
    })
    for (const forbidden of ['WebView', 'TODO', 'FIXME']) {
      if (text.includes(forbidden)) problems.push(`${path}: mentions ${forbidden}`)
    }
    if (/!\.|!\)/.test(text) && kotlin) problems.push(`${path}: possible force unwrap in Kotlin`)
  }
  // Both parsers speak the same width and keep the same scroll depth.
  const swift = readFileSync(join(ios, 'DevTerminal.swift'), 'utf8')
  const kotlin = readFileSync(join(android, 'dev/DevTerminal.kt'), 'utf8')
  for (const fact of ['width = 80', 'WIDTH = 80', 'maxLines = 1_000', 'MAX_LINES = 1000']) {
    if (!swift.includes(fact) && !kotlin.includes(fact) && !swift.concat(kotlin).includes(fact)) {
      problems.push(`neither parser states ${fact}`)
    }
  }
  return problems
}
