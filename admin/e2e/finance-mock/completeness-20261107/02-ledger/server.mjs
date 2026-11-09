import { createServer } from 'vite'
import { resolve } from 'node:path'
import { ADMIN_PORT, REPO_ROOT } from '../../../navigation/lib/config.mjs'

// The ordinary Finance fixtures and Vite config, with source resolution for
// this cold worktree. Avoid compiling unrelated workspace/native packages.
export async function startLedgerAuditServer() {
  const root = resolve(REPO_ROOT, 'admin')
  const aliases = {
    '@nessie/client-core': 'packages/client-core/src/index.ts',
    '@nessie/schemas/custom-theme': 'packages/schemas/src/custom-theme.ts',
    '@nessie/schemas': 'packages/schemas/src/index.ts',
    '@nessie/screen-bar': 'packages/screen-bar/src/index.ts',
    '@nessie/executor-protocol': 'executor/packages/protocol/src/index.ts',
    '@unlikeotherai/billing-statement-protocol': 'packages/billing-statement-protocol/src/index.ts',
  }
  const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'),
    cacheDir: resolve(REPO_ROOT, 'node_modules/.vite-ledger-audit'),
    resolve: { alias: [...Object.entries(aliases).map(([find, path]) => ({
      find: new RegExp(`^${find}$`), replacement: resolve(REPO_ROOT, path),
    })), { find: /^@nessie\/executor-protocol\/(.+)$/,
      replacement: `${resolve(REPO_ROOT, 'executor/packages/protocol/src').replaceAll('\\', '/')}/$1.ts` }] },
    optimizeDeps: { entries: ['e2e/finance-mock/index.html', 'e2e/finance-mock/entry.html'] },
    server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  return server
}
