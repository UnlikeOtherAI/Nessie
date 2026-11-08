import { execFileSync } from 'node:child_process'
import { resolve, relative } from 'node:path'
import { createServer } from 'vite'
import { ADMIN_PORT, ADMIN_ROOT, ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
export const agentBaseRevision = 'c5fc2af6b179c8a5b9fb133a84190bf7686bae1f'
export const startAgentExportsServer = async base => {
  const aliases = { '@nessie/client-core': 'packages/client-core/src/index.ts',
    '@nessie/schemas/custom-theme': 'packages/schemas/src/custom-theme.ts', '@nessie/schemas': 'packages/schemas/src/index.ts',
    '@nessie/screen-bar': 'packages/screen-bar/src/index.ts', '@nessie/executor-protocol': 'executor/packages/protocol/src/index.ts',
    '@unlikeotherai/billing-statement-protocol': 'packages/billing-statement-protocol/src/index.ts' }
  const protocol = resolve(REPO_ROOT, 'executor/packages/protocol/src').replaceAll('\\', '/')
  const server = await createServer({ root: ADMIN_ROOT, configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
    cacheDir: resolve(ADMIN_ROOT, `node_modules/.vite-finance-agent-${base ? 'base' : 'final'}`),
    resolve: { alias: [...Object.entries(aliases).map(([find, path]) => ({ find: new RegExp(`^${find}$`),
      replacement: resolve(REPO_ROOT, path) })), { find: /^@nessie\/executor-protocol\/(.+)$/, replacement: `${protocol}/$1.ts` }] },
    optimizeDeps: { entries: ['e2e/finance-mock/entry.html', 'e2e/finance-mock/index.html'] },
    plugins: base ? [{ name: 'exact-agent-base', enforce: 'pre', load(id) {
      const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
      if (path.startsWith('admin/src/components/features/finance/') && /\.tsx?$/.test(path)
        || /^admin\/src\/i18n\/locales\/[^/]+\/finance\.json$/.test(path)
        || ['admin/src/pages/FinancePage.tsx', 'admin/src/navigation/finance-surfaces.ts',
          'admin/src/components/shared/FormActions.tsx'].includes(path)) {
        return execFileSync('git', ['show', `${agentBaseRevision}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
      }
    } }] : [], server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  try {
    await server.listen()
    const response = await fetch(`${ADMIN_URL}/e2e/finance-mock/entry.html`)
    if (response.status !== 200 || !(await response.text()).includes('@vite/client')) {
      throw new Error('Agent source fixture failed its health check')
    }
    return server
  } catch (error) { await server.close(); throw error }
}
