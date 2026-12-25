import { readFile } from 'node:fs/promises'
import { RepositorySetupSchema } from '@nessie/schemas'
import { z } from 'zod'

const id = z.string().uuid()
const defaultField = z.string().min(1).max(200).refine(value => value.trim() === value)
const labels = z.array(z.string().regex(/^[\w.+@/-]{1,80}$/)).max(64)
const ticketOrigin = z.string().url().refine(value => {
  const url = new URL(value)
  return url.protocol === 'https:' && value === url.origin
})
export const ticketWorkspaceRepository = RepositorySetupSchema.pick({
  provider: true, host: true, repository: true,
}).extend({
  repositoryId: z.string().regex(/^[1-9]\d{0,18}$/), base: z.string().regex(/^[\w-]+(?:\/[\w-]+)*$/),
  draft: z.boolean(), publisher: z.string().regex(/^[\w.-]{1,128}$/),
}).strict()

// API and worker must both mount the same operator-owned allowlist. It is independent of caller input,
// the personal T3 connection and the webhook setup credential. Never send file paths to T3.
export const ticketWorkspaceSchema = (field = defaultField) => z.object({
  t3EnvironmentId: field.optional(),
  organizationId: id, teamId: id, projectId: id, environmentId: id, machineId: id, t3ProjectId: field,
  quotaSources: z.record(field, field).optional(),
  stagingVersionUrl: z.string().url().refine(value => {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
  }).optional(),
  revision: id, repository: ticketWorkspaceRepository, providers: z.array(field).min(1).max(64), installed: labels,
  isolation: z.literal('dedicated_branch_only'), publisherTokenFile: z.string().min(1),
  ticketOrigin,
}).strict()

// A stock route comes from the verified webhook and T3, which hold no repository token. This row supplies one.
// The token belongs to the account that connected the webhook. Only the worker reads this file.
const ticketPublisherSchema = z.object({
  organizationId: id, teamId: id, projectId: id, host: ticketWorkspaceRepository.shape.host,
  repositoryId: ticketWorkspaceRepository.shape.repositoryId, publisherTokenFile: z.string().min(1), ticketOrigin,
}).strict()

// NESSIE_TICKET_WORKSPACES_FILE is read at admission and offer as well as by the ticket worker.
export async function readTicketWorkspaces(schema = ticketWorkspaceSchema()) {
  const path = process.env.NESSIE_TICKET_WORKSPACES_FILE
  if (!path) return []
  try {
    return schema.array().max(512).parse(JSON.parse(await readFile(path, 'utf8')))
  } catch { throw new Error('Ticket workspace policy is unavailable.') }
}

/** NESSIE_TICKET_PUBLISHERS_FILE. An installation without the file publishes nothing on stock routes. */
export async function readTicketPublishers() {
  const path = process.env.NESSIE_TICKET_PUBLISHERS_FILE
  if (!path) return []
  try {
    return ticketPublisherSchema.array().max(512).parse(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new Error('Ticket publisher policy is unavailable.')
  }
}
