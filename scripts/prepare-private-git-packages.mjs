import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { availableMemoryBytes } from './available-memory.mjs'
import { preparePrivateGitPackage } from './private-git-package-build.mjs'
import { privateGitPackageRecipes } from './private-git-package-recipes.mjs'
import { preparePrivateGitBuildTools } from './private-git-build-tools.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
if (process.argv.length !== 2) throw new Error('This command takes no arguments; recipes are committed and audited')
// Identity's exact-object fetch also initializes the shared producer object store.
let buildTools
for (const recipe of privateGitPackageRecipes) {
  // Memory the OS can hand over now, not just unused pages (macOS keeps released memory as inactive).
  if (availableMemoryBytes() < 10 * 1024 ** 3) throw new Error('Private-package compilation requires 10 GiB of available RAM')
  if (recipe.name === '@deep/agent') buildTools = await preparePrivateGitBuildTools(root)
  console.log(JSON.stringify(preparePrivateGitPackage({
    root, recipe, cacheRoot: join(root, '.artifacts/private-package-preparation'),
    outputRoot: join(root, '.artifacts/private-git-builds'),
    ...(recipe.name === '@deep/agent' ? { buildTools } : {}),
  })))
}
