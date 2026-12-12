import { createHash } from 'node:crypto'
import {
  canonicalExecutorJson, inlineAttachmentIds, inlineAttachmentPath,
  type FrozenTicketCommentPublication, type TicketPublicationFile,
} from '@nessie/schemas'
import { inspectPublicationMarkdown, type PrivateTicketWorkAuthority } from '@nessie/runtime'

export const ticketPublicationHash = (value: unknown): string =>
  createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')

export const ticketPublicationRefused = (): Error =>
  new Error('This exact ticket draft can no longer be published. Prepare a new draft for its owner to review.')

type Basis = FrozenTicketCommentPublication['basis']
type Sources = FrozenTicketCommentPublication['privateSources']

export const ticketPublicationBasisHash = (basis: Basis, sources: Sources): string => ticketPublicationHash({
  basis: [...basis].sort((a, b) => `${a.scopeType}:${a.scopeId}`.localeCompare(`${b.scopeType}:${b.scopeId}`)),
  privateSources: [...sources].sort((a, b) => `${a.sourceChannelId}:${a.sourceAuthorUserId}`
    .localeCompare(`${b.sourceChannelId}:${b.sourceAuthorUserId}`)),
})

/** A continuation may restore fewer implied scopes, but cannot add any unreviewed source. */
export const assertTicketPublicationInvocationBasis = (
  draft: FrozenTicketCommentPublication, basis: Basis, sources: Sources,
): void => {
  const approved = new Set(draft.basis.map(scope => `${scope.scopeType}:${scope.scopeId}`))
  const authors = new Set(draft.privateSources.map(source => `${source.sourceChannelId}:${source.sourceAuthorUserId}`))
  if (basis.some(scope => !approved.has(`${scope.scopeType}:${scope.scopeId}`))
    || sources.some(source => !authors.has(`${source.sourceChannelId}:${source.sourceAuthorUserId}`))) {
    throw ticketPublicationRefused()
  }
}

/** An owner's exact approval cannot export another person's private conversation or agent. */
export const assertTicketPublicationBasis = (
  authority: PrivateTicketWorkAuthority, basis: Basis, sources: Sources,
): void => {
  if (sources.some((source) => source.sourceAuthorUserId !== authority.ownerUserId)) {
    throw ticketPublicationRefused()
  }
  const ownerChannels = new Set(sources.map((source) => source.sourceChannelId))
  const permitted = new Map([
    ['organization', authority.organizationId], ['team', authority.teamId], ['project', authority.projectId],
    ['agent', authority.agentId], ['user', authority.ownerUserId],
  ])
  if (basis.some((scope) => scope.scopeType === 'channel'
    ? scope.scopeId !== authority.channelId && !ownerChannels.has(scope.scopeId)
    : permitted.get(scope.scopeType) !== scope.scopeId)) throw ticketPublicationRefused()
}

const privatePath = (value: string) =>
  /\/api\/(?:attachments|executors|runs|threads)/i.test(value)
  || /\/api\/v1\/(?:executors|agents\/(?:threads|runs)|messaging\/threads)/i.test(value)

/** Only exact approved attachment paths may be substituted into the outgoing Markdown. */
export const rewriteTicketPublicationBody = (
  body: string, files: readonly TicketPublicationFile[], target: (file: TicketPublicationFile) => string,
): string => {
  const originals = new Set(files.map((file) => file.originalId))
  const paths = new Set(files.map((file) => inlineAttachmentPath(file.originalId)))
  const markdown = inspectPublicationMarkdown(body)
  if (markdown.hasHtml || markdown.images.some((src) => !paths.has(src))) throw ticketPublicationRefused()
  if (markdown.links.some((href) => privatePath(href)
    && !paths.has(href))) throw ticketPublicationRefused()
  if ([...paths].some((path) => body.includes(path)
    && !markdown.images.includes(path) && !markdown.links.includes(path))) throw ticketPublicationRefused()
  const referenced = inlineAttachmentIds(body)
  if (referenced.some((id) => !originals.has(id))) throw ticketPublicationRefused()
  let rewritten = body
  for (const file of files) rewritten = rewritten.split(inlineAttachmentPath(file.originalId)).join(target(file))
  // Bare paths, absolute private URLs, thumbnails, encoded paths and private
  // executor URLs must never escape just because the inline parser ignored them.
  const withoutApproved = files.reduce((text, file) => text.split(target(file)).join(''), rewritten)
  if (privatePath(withoutApproved) || /(?:%2f|%252f)api(?:%2f|%252f)/i.test(withoutApproved)) {
    throw ticketPublicationRefused()
  }
  const finalMarkdown = inspectPublicationMarkdown(rewritten)
  const destinations = new Set(files.map(target))
  if (finalMarkdown.images.some((src) => !destinations.has(src))) throw ticketPublicationRefused()
  return rewritten
}
