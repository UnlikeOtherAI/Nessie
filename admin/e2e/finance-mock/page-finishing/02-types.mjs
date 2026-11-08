import ts from 'typescript'
import { resolve } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

const config = ts.readConfigFile(resolve(ADMIN_ROOT, 'tsconfig.json'), ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent({ ...config.config, include: [
  'src/components/features/finance/MockNodes.tsx', 'src/vite-env.d.ts',
  'test/finance-session-receipt-presentation.test.ts',
] }, ts.sys, ADMIN_ROOT)
const aliases = {
  '@nessie/client-core': 'packages/client-core/src/index.ts',
  '@nessie/schemas': 'packages/schemas/src/index.ts',
  '@nessie/schemas/*': 'packages/schemas/src/*',
  '@nessie/screen-bar': 'packages/screen-bar/src/index.ts',
  '@nessie/executor-protocol': 'executor/packages/protocol/src/index.ts',
  '@nessie/executor-protocol/*': 'executor/packages/protocol/src/*',
  '@unlikeotherai/billing-statement-protocol': 'packages/billing-statement-protocol/src/index.ts',
}
parsed.options.paths = Object.fromEntries(Object.entries(aliases).map(([key, value]) => [key, [resolve(REPO_ROOT,
  value)]]))
parsed.options.types = [...new Set([...(parsed.options.types ?? []), 'node'])]
const program = ts.createProgram(parsed.fileNames, parsed.options)
const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)]
if (diagnostics.length) console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
  getCanonicalFileName: file => file, getCurrentDirectory: () => REPO_ROOT, getNewLine: () => '\n',
}))
const output = 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/02-receipt-review'
await mkdir(output, { recursive: true })
await writeFile(resolve(output, 'types.json'), JSON.stringify({
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  host: process.env.COMPUTERNAME, files: parsed.fileNames, strict: parsed.options.strict,
  noUnusedLocals: parsed.options.noUnusedLocals, noUncheckedIndexedAccess: parsed.options.noUncheckedIndexedAccess,
  diagnostics: diagnostics.map(item => ts.flattenDiagnosticMessageText(item.messageText, '\n')),
}, null, 2))
if (diagnostics.length) process.exitCode = 1
else console.log('PASS strict receipt presentation and UI types, using own source aliases')
