import { DeliveryShaSchema } from '@nessie/schemas'
import { z } from 'zod'
import type { Request } from './dev-ticket-pull-request.js'

const emptyCommitRange = z.tuple([])

/** A merge is contained when Forgejo finds no commit reachable from it after excluding the deployed history. */
export async function forgejoDeploymentContainsMerge(
  request: Request, repository: string, merged: string, deployed: string
) {
  if (!DeliveryShaSchema.safeParse(merged).success || !DeliveryShaSchema.safeParse(deployed).success) return false
  const path = repository.split('/').map(encodeURIComponent).join('/')
  const query = new URLSearchParams({ sha: merged, not: deployed, limit: '1', stat: 'false',
    verification: 'false', files: 'false' })
  return emptyCommitRange.safeParse(await request(`/repos/${path}/commits?${query}`)).success
}
