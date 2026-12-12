import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { loadConfig } from '@nessie/config'
import { syncNessieApps } from '@nessie/mcp-manage'
import { loadNessieAppManifest } from '@nessie/nessie-apps/load'

/**
 * Write Nessie's own apps into the catalogue at deploy, after the migrations
 * and before the rollout (docs/standards/app-store.md → "Nessie's apps").
 * Invoke with:
 *   pnpm --filter @nessie/api sync:apps
 *
 * Safe to run from several places at once: the sync holds one advisory lock,
 * and a second run finds every row already current and writes nothing.
 */
const main = async (): Promise<void> => {
  const manifest = loadNessieAppManifest()
  const prisma = getPrismaClient()
  try {
    const result = await syncNessieApps(prisma, manifest, {
      deepCrmMcpUrl: loadConfig().integrations.deepCrmMcpUrl,
    })
    console.log(`Nessie apps: ${manifest.entries.length} in the manifest; created ${result.created.length}, `
      + `updated ${result.updated.length}, unchanged ${result.unchanged}, retired ${result.retired.length}.`)
    for (const [label, slugs] of [['Created', result.created], ['Updated', result.updated],
      ['Retired', result.retired]] as const) {
      if (slugs.length > 0) console.log(`${label}: ${slugs.join(', ')}`)
    }
    if (result.missing.length > 0) {
      // A product's own migration creates its row; the manifest only lists it.
      console.warn(`No catalogue row yet for the products: ${result.missing.join(', ')}.`)
    }
    if (result.heldByCatalogue.length > 0) {
      // The public catalogue owns these rows, which the database keeps its own.
      console.warn(`The public catalogue owns the rows of: ${result.heldByCatalogue.join(', ')}. They were left as they are.`)
    }
    if (result.frozen.length > 0) {
      console.warn(`Connections still use the previous address or sign-in of: ${result.frozen.join(', ')}. `
        + 'Their listings are current; their connection details change once nobody is connected.')
    }
  } finally {
    await disconnectPrismaClient()
  }
}

main().catch((error) => {
  console.error('Nessie app sync failed:', error)
  process.exitCode = 1
})
