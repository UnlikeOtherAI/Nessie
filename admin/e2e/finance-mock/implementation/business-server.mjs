import { createServer } from 'vite'
import { relative, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { ADMIN_PORT, ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

/** Resolve this worktree's unbuilt browser dependencies from source; never borrow dist or node_modules. */
export const startBusinessServer = async ({ plugins = [], cacheName = 'business-implementation', immutableRevision } = {}) => {
  const protocol = resolve(REPO_ROOT, 'executor/packages/protocol/src').replaceAll('\\', '/')
  const pinned = new Map()
  const aliases = {
    '@nessie/client-core': 'packages/client-core/src/index.ts',
    '@nessie/schemas/custom-theme': 'packages/schemas/src/custom-theme.ts',
    '@nessie/schemas': 'packages/schemas/src/index.ts',
    '@nessie/screen-bar': 'packages/screen-bar/src/index.ts',
    '@nessie/executor-protocol': 'executor/packages/protocol/src/index.ts',
    '@unlikeotherai/billing-statement-protocol': 'packages/billing-statement-protocol/src/index.ts',
  }
  const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
    cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-${cacheName}`),
    resolve: { alias: [...Object.entries(aliases).map(([find, path]) => ({ find: new RegExp(`^${find}$`),
      replacement: resolve(REPO_ROOT, path) })), { find: /^@nessie\/executor-protocol\/(.+)$/,
      replacement: `${protocol}/$1.ts` }] },
    optimizeDeps: { entries: ['e2e/finance-mock/index.html'] },
    plugins: [...plugins, ...immutableRevision ? [{ name: 'immutable-finance-base', enforce: 'pre',
      configResolved(config) { config.server.watch = null }, load(id) {
      const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
      if (path.startsWith('admin/src/components/features/finance/') && /\.(?:tsx?|json)$/.test(path)
        || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)
        || ['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts'].includes(path)) {
        if (!pinned.has(path)) pinned.set(path, execFileSync('git', ['show', `${immutableRevision}:${path}`],
          { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
        return pinned.get(path)
      }
    } }] : []],
    server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  return server
}
