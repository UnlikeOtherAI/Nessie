import { createServer } from 'vite'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../../', import.meta.url))

// Local audit only: use the existing Finance fixtures and this checkout's
// workspace source exports, without compiling the backend or native packages.
export async function startReceiptAuditServer() {
  const server = await createServer({
    root,
    configFile: resolve(root, 'vite.config.ts'),
    cacheDir: resolve(root, 'node_modules/.vite-receipt-completeness'),
    optimizeDeps: { entries: ['e2e/finance-mock/index.html', 'e2e/finance-mock/entry.html'] },
    resolve: { alias: [
      { find: /^@nessie\/executor-protocol\/(.+)$/, replacement: resolve(root, '../executor/packages/protocol/src/$1.ts') },
      ...Object.entries({
        '@nessie/client-core': '../packages/client-core/src/index.ts',
        '@nessie/schemas/custom-theme': '../packages/schemas/src/custom-theme.ts',
        '@nessie/schemas': '../packages/schemas/src/index.ts',
        '@nessie/config': '../packages/config/src/index.ts',
        '@nessie/screen-bar': '../packages/screen-bar/src/index.ts',
        '@nessie/site-agent-browser/page-tools': '../packages/site-agent-browser/src/page-tool-descriptors.ts',
        '@nessie/site-agent-browser': '../packages/site-agent-browser/src/index.ts',
        '@nessie/website-chat': '../packages/website-chat/src/index.ts',
        '@nessie/sign-in-surface': '../packages/sign-in-surface/src/index.ts',
        '@nessie/executor-protocol': '../executor/packages/protocol/src/index.ts',
        '@unlikeotherai/billing-statement-protocol': '../packages/billing-statement-protocol/src/index.ts',
      }).map(([find, path]) => ({ find, replacement: resolve(root, path) })),
    ] },
    server: { port: 6531, strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  const response = await fetch('http://127.0.0.1:6531/e2e/finance-mock/index.html')
  if (!response.ok || !(await response.text()).includes('@vite/client')) {
    await server.close()
    throw new Error('Receipt audit Vite health check failed')
  }
  return server
}
