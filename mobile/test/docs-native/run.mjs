// Host check of the native document readers and writers on cases.txt, of Docs addresses on addresses.txt, and of
// what a spreadsheet works out by itself (sheets.swift).
//   node mobile/test/docs-native/run.mjs            the Swift reader (needs swiftc)
//   node mobile/test/docs-native/run.mjs --kotlin   also the Kotlin reader, through the generated Android project
// The Kotlin half needs `mobile/android` (`expo prebuild` in mobile/) and an Android SDK.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const test = join(root, 'mobile/test/docs-native')
const ios = join(root, 'mobile/modules/nessie-chat/ios')
const cases = join(test, 'cases.txt')
const run = (tool, args, options = {}) => execFileSync(tool, args, { stdio: 'inherit', ...options })
const work = mkdtempSync(join(tmpdir(), 'docs-native-'))
try {
  const executable = join(work, 'docs')
  run('swiftc', ['-swift-version', '5', join(ios, 'ChatMarkdownParser.swift'),
    ...readdirSync(join(ios, 'Docs'))
      .filter(name => /^Docs(HTML|Markdown|Entities|Model|Place|VersionDiff|SheetRules|SheetWrites|SheetFindState|WorkbookProgress)/.test(name))
      .map(name => join(ios, 'Docs', name)),
    join(root, 'packages/mobile-ui/ios/Sources/NessieUI/Lists/Sheet/SheetGeometry.swift'),
    join(test, 'sheets.swift'), join(test, 'html-edit.swift'), join(test, 'main.swift'), '-o', executable])
  run(executable, [cases, join(test, 'addresses.txt')])
  if (process.argv.includes('--kotlin')) {
    const project = join(root, 'mobile/android')
    if (!existsSync(join(project, 'gradlew'))) throw new Error('mobile/android is missing: run `expo prebuild` in mobile/ first')
    const init = join(work, 'docs-native.init.gradle')
    writeFileSync(init, `allprojects {
  afterEvaluate { project ->
    if (project.name == 'nessie-chat') {
      project.android.sourceSets.test.java.srcDir(new File('${join(test, 'kotlin')}'))
      project.tasks.withType(Test).configureEach { systemProperty 'docs.cases', '${cases}'; systemProperty 'docs.addresses', '${join(test, 'addresses.txt')}' }
    }
  }
}
`)
    run('./gradlew', [':nessie-chat:testDebugUnitTest', '--tests', 'works.nessie.chat.DocsHtmlTest',
      '--tests', 'works.nessie.chat.DocsSheetFindTest',
      '--tests', 'works.nessie.chat.DocsWorkbookProgressTest',
      '--console=plain', '-I', init], { cwd: project })
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
