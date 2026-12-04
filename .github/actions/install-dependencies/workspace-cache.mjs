import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

const installFields = ['name', 'version', 'packageManager', 'engines', 'os', 'cpu', 'libc', 'bin', 'directories',
  'dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta',
  'dependenciesMeta', 'bundledDependencies', 'bundleDependencies', 'pnpm', 'workspaces']
const installScripts = ['pnpm:devPreinstall', 'preinstall', 'install', 'postinstall', 'prepublish', 'preprepare',
  'prepare', 'postprepare']

export function installedWorkspace(root, packages) {
  const directories = [...new Set(['', ...packages.map(pkg => relative(root, pkg.path))])].sort()
  const hash = createHash('sha256')
  let cacheable = true
  for (const directory of directories) {
    const manifest = JSON.parse(readFileSync(join(root, directory, 'package.json'), 'utf8'))
    // Workspace lifecycle hooks may read arbitrary source files or write outside node_modules.
    if (installScripts.some(name => manifest.scripts?.[name])) cacheable = false
    const inputs = installFields.map(field => manifest[field] ?? null)
    hash.update(JSON.stringify([directory, inputs]))
  }
  return { hash: hash.digest('hex'), cacheable, paths: directories.map(dir => join(dir, 'node_modules')) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const workspace = installedWorkspace(process.cwd(), JSON.parse(readFileSync(0, 'utf8')))
  console.log(`manifests=${workspace.hash}\ncacheable=${workspace.cacheable}`)
  console.log(['paths<<WORKSPACE_PATHS', ...workspace.paths, 'WORKSPACE_PATHS'].join('\n'))
}
