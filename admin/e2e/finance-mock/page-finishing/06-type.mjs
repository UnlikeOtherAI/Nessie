import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { REPO_ROOT } from '../../navigation/lib/config.mjs'

const output = resolve(process.env.FINANCE_EVIDENCE_DIR
  ?? 'D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/06-scan-recovery')
await mkdir(output, { recursive: true })
const path = resolve(output, 'tsconfig.json')
const aliases = {
  '@nessie/client-core': ['packages/client-core/src/index.ts'],
  '@nessie/schemas': ['packages/schemas/src/index.ts'],
  '@nessie/schemas/custom-theme': ['packages/schemas/src/custom-theme.ts'],
  '@nessie/screen-bar': ['packages/screen-bar/src/index.ts'],
  '@nessie/executor-protocol': ['executor/packages/protocol/src/index.ts'],
  '@nessie/executor-protocol/*': ['executor/packages/protocol/src/*'],
  '@unlikeotherai/billing-statement-protocol': ['packages/billing-statement-protocol/src/index.ts'],
}
await writeFile(path, JSON.stringify({ extends: resolve(REPO_ROOT, 'admin/tsconfig.json'),
  compilerOptions: { baseUrl: REPO_ROOT, skipLibCheck: true, strict: true, noEmit: true,
    typeRoots: [resolve(REPO_ROOT, 'node_modules/@types')], types: ['node', 'vite/client'], paths: aliases },
  include: [], files: ['admin/src/pages/FinancePage.tsx',
    'admin/src/components/features/finance/FinanceMockScreen.tsx',
    'admin/test/finance-session-scan-recovery.test.ts'].map(file => resolve(REPO_ROOT, file)),
}, null, 2))
execFileSync(process.execPath, [resolve(REPO_ROOT, 'node_modules/typescript/bin/tsc'), '-p', path],
  { cwd: REPO_ROOT, stdio: 'inherit' })
