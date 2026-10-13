import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { syncOwnedCatalog } from '@nessie/mcp-manage'

/** Full public publication only: pnpm --filter @nessie/api sync:registry. */
const main = async (): Promise<void> => {
  if (process.argv.length > 2) throw new Error('Catalog refresh accepts no partial-page options')
  try {
    const result = await syncOwnedCatalog(getPrismaClient(), { force: true,
      onStarted: (id) => console.log(`Catalog refresh ${id} started`),
    })
    console.log(JSON.stringify(result))
    if (result.outcome === 'failed') process.exitCode = 1
  } finally { await disconnectPrismaClient() }
}
void main().catch(() => { console.error('Catalog refresh failed'); process.exitCode = 1 })