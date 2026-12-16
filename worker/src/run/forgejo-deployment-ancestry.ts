import { DeliveryShaSchema } from '@nessie/schemas'
import { z } from 'zod'
import type { Request } from './dev-ticket-pull-request.js'

const comparison = z.object({ commits: z.array(z.object({
  sha: DeliveryShaSchema, parents: z.array(z.object({ sha: DeliveryShaSchema })).max(32),
})).max(250) })

/** Forgejo's compare response has no merge-base verdict. Follow its parent links from the deployed SHA. */
export async function forgejoDeploymentContainsMerge(request: Request, repository: string, merged: string, deployed: string) {
  if (!DeliveryShaSchema.safeParse(merged).success || !DeliveryShaSchema.safeParse(deployed).success) return false
  const path = repository.split('/').map(encodeURIComponent).join('/')
  const response = comparison.safeParse(await request(`/repos/${path}/compare/${merged}...${deployed}`))
  if (!response.success) return false
  const parents = new Map(response.data.commits.map(commit => [commit.sha, commit.parents]))
  const pending = [deployed]
  const seen = new Set<string>()
  while (pending.length) {
    const sha = pending.pop()!
    if (sha === merged) return true
    if (seen.has(sha)) continue
    seen.add(sha)
    pending.push(...(parents.get(sha) ?? []).map(parent => parent.sha))
  }
  return false
}
