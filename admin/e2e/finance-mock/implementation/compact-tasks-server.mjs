import { execFileSync } from 'node:child_process'
import { relative } from 'node:path'
import { REPO_ROOT } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from './business-server.mjs'

export const COMPACT_TASK_BASE = 'f1aaa86f7885b083d7985d2f318b73110f2dbf4f'
// Read immutable base sources in the assigned worktree. No checkout/reset/copy or other tree writes.
const baseSources = new Set(['admin/src/pages/FinancePage.tsx',
  'admin/src/components/features/finance/FinanceMockScreen.tsx',
  'admin/src/components/features/finance/ReceiptRecordActions.tsx'])
export const startCompactTaskServer = (base = false) => startBusinessServer({ plugins: base ? [{
  name: 'finance-compact-actual-base', enforce: 'pre',
  load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (baseSources.has(path)) return execFileSync('git', ['show', `${COMPACT_TASK_BASE}:${path}`],
      { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
  },
}] : [] })
