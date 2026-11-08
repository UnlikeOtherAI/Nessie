import { createServer } from 'vite'
import { resolve } from 'node:path'
import { ADMIN_PORT, ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

/** Resolve this worktree's unbuilt browser dependencies from source; never borrow dist or node_modules. */
export const startBusinessServer = async ({ plugins = [], cacheName = 'business-implementation' } = {}) => {
  const protocol = resolve(REPO_ROOT, 'executor/packages/protocol/src').replaceAll('\\', '/')
  const aliases = {
    '@nessie/client-core': 'packages/client-core/src/index.ts',
    '@nessie/schemas/custom-theme': 'packages/schemas/src/custom-theme.ts',
    '@nessie/schemas': 'packages/schemas/src/index.ts',
    '@nessie/screen-bar': 'packages/screen-bar/src/index.ts',
    '@nessie/executor-protocol': 'executor/packages/protocol/src/index.ts',
    '@unlikeotherai/billing-statement-protocol': 'packages/billing-statement-protocol/src/index.ts',
  }
  const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
    cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-${cacheName}`), plugins,
    resolve: { alias: [...Object.entries(aliases).map(([find, path]) => ({ find: new RegExp(`^${find}$`),
      replacement: resolve(REPO_ROOT, path) })), { find: /^@nessie\/executor-protocol\/(.+)$/,
      replacement: `${protocol}/$1.ts` }] },
    optimizeDeps: { entries: ['e2e/finance-mock/index.html'] },
    server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  return server
}
