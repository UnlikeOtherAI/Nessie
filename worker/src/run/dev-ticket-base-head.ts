import { z } from 'zod'
import type { Request } from './dev-ticket-pull-request.js'
import { repositoryRoot } from './dev-ticket-workspace.js'
import type { TicketWriter } from './dev-ticket-writer.js'

const sha = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/)
const branch = z.object({ name: z.string(), commit: z.object({ sha }) })

/** Read the configured GitHub target by numeric repository ID. A PR's base SHA
 * can lag behind its target branch. Never substitute it for a missing tip. */
export async function readTicketBaseHead(writer: TicketWriter, request: Request) {
  const repo = writer.intent.repository
  if (repo.provider !== 'github') return null
  const path = repositoryRoot(repo) + '/branches/' + encodeURIComponent(repo.base)
  const ref = branch.safeParse(await request(path).catch(() => null)).data
  return ref?.name === repo.base ? ref.commit.sha : null
}
