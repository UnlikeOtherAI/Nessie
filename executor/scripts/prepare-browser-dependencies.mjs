import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { chmod, cp, readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'

/** Preserve upstream assets and licences; never resolve browsers through npx at runtime. */
export const prepareBrowserDependencies = async (runtimeDirectory, entryPoint, platform) => {
  const resolver = createRequire(entryPoint)
  const upstream = createRequire(resolver.resolve('@playwright/mcp'))
  const digests = {}
  const walk = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (platform !== 'win32') await chmod(path, 0o755)
        await walk(path)
      }
      else if (entry.isFile()) {
        if (platform !== 'win32') await chmod(path, (await stat(path)).mode & ~0o022)
        digests[relative(runtimeDirectory, path).replaceAll('\\', '/')] =
          createHash('sha256').update(await readFile(path)).digest('hex')
      } else throw new Error('Browser packages must contain ordinary files and directories.')
    }
  }
  for (const name of ['@playwright/mcp', 'playwright', 'playwright-core']) {
    const source = dirname((name === '@playwright/mcp' ? resolver : upstream).resolve(`${name}/package.json`))
    const target = join(runtimeDirectory, 'node_modules', name)
    await cp(source, target, { recursive: true, dereference: true,
      filter: path => relative(source, path).split(/[\\/]/)[0] !== 'node_modules' })
    await walk(target)
  }
  return digests
}
