import type { Prisma } from '@prisma/client'
import { ExecutorStandaloneT3AuthoritySchema, readRepositorySource, repositoryVerified, t3RepositoryIdentity,
  type StandaloneT3RepositoryStatusSchema } from '@nessie/schemas'
import type { z } from 'zod'

type Scope = { organizationId: string; teamId: string; projectId: string }
type Selection = { repository?: string; baseRef?: string }

/** Call only after admitting the requester to this exact project in the selected team. */
export async function standaloneT3Repository(db: Prisma.TransactionClient, scope: Scope, selection?: Selection) {
  const { organizationId, teamId, projectId } = scope
  const candidates = await db.agentTrigger.findMany({ where: { type: 'webhook', scopeProjectId: projectId,
    enabled: true, status: 'active', agent: { organizationId, deletedAt: null },
    targetChannel: { organizationId, projectId } }, select: { config: true } })
  const verified = new Map<string, z.infer<typeof ExecutorStandaloneT3AuthoritySchema>>()
  for (const { config } of candidates) {
    const source = readRepositorySource(config)
    if (!source || source.teamId !== teamId || source.projectId !== projectId || !repositoryVerified(source)) continue
    const authority = ExecutorStandaloneT3AuthoritySchema.safeParse({ teamId, projectId, host: source.host,
      repository: source.repository, baseRef: 'origin/' + source.base }).data
    if (authority) verified.set(JSON.stringify([t3RepositoryIdentity(authority.host, authority.repository),
      authority.baseRef]), authority)
  }
  const choices = [...verified.values()].sort((a, b) => t3RepositoryIdentity(a.host, a.repository)
    .localeCompare(t3RepositoryIdentity(b.host, b.repository)) || a.baseRef.localeCompare(b.baseRef))
  const requested = selection?.repository?.toLowerCase()
  const eligible = choices.filter(entry => (!requested || requested === entry.repository.toLowerCase()
    || requested === t3RepositoryIdentity(entry.host, entry.repository))
    && (!selection?.baseRef || selection.baseRef === entry.baseRef))
  const authority = eligible.length === 1 ? eligible[0] : undefined
  const repositories: Array<{ repository: string; baseRef: string }> = []
  // Leave room for the rest of the tool report. Selection still uses every verified choice.
  let remaining = 5_000
  for (const { host, repository, baseRef } of choices.slice(0, 50)) {
    const item = { repository: `${host}/${repository}`, baseRef }
    const cost = JSON.stringify(item).length + 1
    if (remaining < cost) break
    repositories.push(item)
    remaining -= cost
  }
  const repositoriesOmitted = choices.length - repositories.length
  const guide: z.infer<typeof StandaloneT3RepositoryStatusSchema> = {
    ...(choices.length === 0 ? {
      code: 't3_repository_webhook_required', nextStep: 'verify_project_repository_webhook',
      message: 'Verify and enable a repository webhook in this Nessie project using an existing pull request linked to a ticket.',
    } : !authority ? {
      code: 't3_repository_selection_required', nextStep: 'choose_verified_repository',
      message: 'Choose a verified repository for this project. Send repository as host/owner/repo and use its approved base.',
    } : {
      code: 'ready', nextStep: 'check_t3_checkout',
      message: 'Check the verified repository and base on the selected Computer with t3_project_checkout.',
    }),
    repositories,
    repositoriesTruncated: repositoriesOmitted > 0,
    repositoriesOmitted,
  }
  return { authority, guide }
}
