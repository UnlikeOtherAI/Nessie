import { createServer } from 'vite'
import { resolve } from 'node:path'
import { ADMIN_PORT, ADMIN_ROOT, REPO_ROOT } from '../../../navigation/lib/config.mjs'

// Run the existing Finance fixture against this checkout's sources. In a fresh
// worktree these packages' default exports point to unbuilt dist directories.
// This is fixture setup only; it does not replace any component or behavior.
export const startSourceServer = async () => {
  const protocol = resolve(REPO_ROOT, 'executor/packages/protocol/src')
  const server = await createServer({
    root: ADMIN_ROOT,
    configFile: resolve(ADMIN_ROOT, 'vite.config.ts'),
    cacheDir: resolve(ADMIN_ROOT, 'node_modules/.vite-finance-business-audit'),
    optimizeDeps: { entries: ['e2e/finance-mock/index.html'] },
    resolve: { alias: [
      { find: /^@nessie\/client-core$/, replacement: resolve(REPO_ROOT, 'packages/client-core/src/index.ts') },
      { find: /^@nessie\/schemas$/, replacement: resolve(REPO_ROOT, 'packages/schemas/src/index.ts') },
      { find: /^@nessie\/schemas\/custom-theme$/, replacement: resolve(REPO_ROOT, 'packages/schemas/src/custom-theme.ts') },
      { find: /^@nessie\/executor-protocol$/, replacement: `${protocol}/index.ts` },
      { find: /^@nessie\/executor-protocol\/(.+)$/, replacement: `${protocol}/$1.ts` },
      { find: /^@unlikeotherai\/billing-statement-protocol$/,
        replacement: resolve(REPO_ROOT, 'packages/billing-statement-protocol/src/index.ts') },
    ] },
    server: { port: ADMIN_PORT, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  console.log(`Finance business audit fixture: http://127.0.0.1:${ADMIN_PORT}`)
  return server
}
