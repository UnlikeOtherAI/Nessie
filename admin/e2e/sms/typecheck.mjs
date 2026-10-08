import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Typecheck the fixture and its actual transitive imports, without needing a
// build of the entire server workspace for a browser-only design review.
const root = fileURLToPath(new URL('../../../', import.meta.url))
process.chdir(root)
const config = ts.readConfigFile(`${root}/admin/tsconfig.json`, ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, `${root}/admin`)
parsed.options.paths = Object.fromEntries(['schemas', 'client-core', 'screen-bar'].map((name) => [
  `@nessie/${name}`, [`${root}/packages/${name}/src/index.ts`],
]))
const files = ts.sys.readDirectory(`${root}/admin/e2e/sms`, ['.ts', '.tsx'], ['**/artifacts/**'])
const program = ts.createProgram(files, parsed.options)
const diagnostics = ts.getPreEmitDiagnostics(program)
if (diagnostics.length) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => root, getCanonicalFileName: (file) => file, getNewLine: () => '\n',
  }))
  process.exitCode = 1
} else console.log('SMS fixture and transitive imports: typecheck passed')
