// Resolve this checkout's workspace sources for the existing isolated fixtures.
// This avoids compiling unrelated packages merely to audit Finance UI.
import { createServer } from 'vite'
import { readdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const root = resolve(repo, 'admin')
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const startFinanceAuditServer = async () => {
  const alias = []
  for (const group of ['packages', 'executor/packages']) {
    for (const entry of await readdir(resolve(repo, group))) {
      const folder = resolve(repo, group, entry)
      if (!existsSync(resolve(folder, 'package.json'))) continue
      const pkg = JSON.parse(await readFile(resolve(folder, 'package.json'), 'utf8'))
      for (const [key, target] of Object.entries(pkg.exports ?? {})) {
        let source = typeof target === 'string' ? target : target.types ?? target.default
        if (!source) continue
        if (source.startsWith('./dist/')) source = source.replace('./dist/', './src/').replace(/(?:\.d\.ts|\.js)$/, '.ts')
        const name = pkg.name + (key === '.' ? '' : key.slice(1))
        if (key.includes('*')) {
          alias.push({ find: new RegExp(`^${escape(name).replace('\\*', '(.+)')}$`),
            replacement: resolve(folder, source).replaceAll('\\', '/').replace('*', '$1') })
        } else if (existsSync(resolve(folder, source))) {
          alias.push({ find: new RegExp(`^${escape(name)}$`), replacement: resolve(folder, source) })
        }
      }
    }
  }
  const server = await createServer({ root, configFile: resolve(root, 'vite.config.ts'),
    cacheDir: resolve(root, 'node_modules/.vite-finance-audit-04'), resolve: { alias },
    optimizeDeps: { entries: ['e2e/finance-mock/index.html', 'e2e/finance-mock/entry.html'] },
    server: { port: Number(process.env.NESSIE_ADMIN_PORT ?? 6537), strictPort: true, host: '127.0.0.1' },
  })
  await server.listen()
  console.log('Finance audit fixture listening on reserved port')
  return server
}
