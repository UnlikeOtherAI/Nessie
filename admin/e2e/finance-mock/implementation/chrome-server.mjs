import { createServer } from 'vite'
import { execFileSync } from 'node:child_process'
import { relative, resolve } from 'node:path'
import { ADMIN_PORT, ADMIN_ROOT, REPO_ROOT } from '../../navigation/lib/config.mjs'

export const CHROME_BASE = 'f1aaa86f7885b083d7985d2f318b73110f2dbf4f'
export const startChromeServer = async base => {
  const aliases = {
    '@nessie/client-core': 'packages/client-core/src/index.ts',
    '@nessie/schemas/custom-theme': 'packages/schemas/src/custom-theme.ts',
    '@nessie/schemas': 'packages/schemas/src/index.ts',
    '@nessie/screen-bar': 'packages/screen-bar/src/index.ts',
    '@nessie/executor-protocol': 'executor/packages/protocol/src/index.ts',
    '@unlikeotherai/billing-statement-protocol': 'packages/billing-statement-protocol/src/index.ts',
  }
  const pinned = new Map()
  const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
    cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-chrome-${base ? 'base' : 'after'}`),
    resolve: { alias: [...Object.entries(aliases).map(([find, path]) => ({ find: new RegExp(`^${find}$`),
      replacement: resolve(REPO_ROOT, path) })), { find: /^@nessie\/executor-protocol\/(.+)$/,
      replacement: resolve(REPO_ROOT, 'executor/packages/protocol/src').replaceAll('\\', '/') + '/$1.ts' }] },
    optimizeDeps: { entries: ['e2e/finance-mock/index.html', 'e2e/finance-mock/entry.html'] },
    plugins: base ? [{ name: 'finance-chrome-actual-base', enforce: 'pre', load(id) {
      const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
      if (/^admin\/src\/components\/features\/finance\/.*\.tsx?$/.test(path)
        || ['admin/src/layouts/admin-shell/FinanceSidebarContent.tsx',
          'admin/src/layouts/admin-shell/UserMenuPopover.tsx'].includes(path)) {
        if (!pinned.has(path)) pinned.set(path,
          execFileSync('git', ['show', `${CHROME_BASE}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' }))
        return pinned.get(path)
      }
    } }] : [],
    server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  return server
}
