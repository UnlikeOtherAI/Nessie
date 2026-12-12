import assert from 'node:assert/strict'
import test from 'node:test'
import { publicationMarkdownEquivalent, type PrivateTicketWorkAuthority } from '@nessie/runtime'
import { FrozenTicketCommentPublicationSchema, type TicketPublicationFile } from '@nessie/schemas'
import { assertTicketPublicationBasis, rewriteTicketPublicationBody,
  ticketPublicationBasisHash } from '../src/ticket-publication-content.js'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const authority: PrivateTicketWorkAuthority = { ownerUserId: id(1), organizationId: id(2),
  agentId: id(3), teamId: id(4), projectId: id(5), boardId: id(6), channelId: id(7),
  taskId: id(8), workId: id(9), triggerId: id(10), threadId: id(11) }
const file: TicketPublicationFile = { originalId: id(12), attachmentId: id(13),
  filename: 'screen.png', mime: 'image/png', sizeBytes: 68, sha256: 'a'.repeat(64) }

test('exact owned draft can retain its agent basis; another private author, agent or project cannot be exported', () => {
  const basis = [{ scopeType: 'agent', scopeId: authority.agentId },
    { scopeType: 'channel', scopeId: authority.channelId }]
  const sources = [{ sourceAuthorUserId: authority.ownerUserId, sourceChannelId: authority.channelId }]
  assert.doesNotThrow(() => assertTicketPublicationBasis(authority, basis, sources))
  assert.throws(() => assertTicketPublicationBasis(authority, basis,
    [{ ...sources[0]!, sourceAuthorUserId: id(20) }]))
  assert.throws(() => assertTicketPublicationBasis(authority, basis,
    [{ ...sources[0]!, sourceAuthorUserId: null }]))
  for (const scopeType of ['agent', 'project', 'team', 'user', 'unknown']) {
    assert.throws(() => assertTicketPublicationBasis(authority, [...basis, { scopeType, scopeId: id(20) }], sources))
  }
  assert.equal(ticketPublicationBasisHash(basis, sources), ticketPublicationBasisHash([...basis].reverse(), sources))
})

test('only the approved exact inline screenshot is substituted; private and unapproved artifact references fail closed', () => {
  const approved = `/api/attachments/${file.originalId}`
  const target = () => 'https://uploads.linear.app/approved.png'
  assert.equal(rewriteTicketPublicationBody(`Login fixed. ![Result](${approved})`, [file], target),
    'Login fixed. ![Result](https://uploads.linear.app/approved.png)')
  for (const image of ['![Proof][image]', '![image][]', '![image]']) {
    assert.throws(() => rewriteTicketPublicationBody(`${image}\n\n[image]: https://example.test/unapproved.png`, [file], target))
    assert.match(rewriteTicketPublicationBody(`${image}\n\n[image]: ${approved}`, [file], target),
      /\[image\]: https:\/\/uploads\.linear\.app\/approved\.png/)
  }
  for (const body of [
    `![Other](/api/attachments/${id(20)})`, approved, `![Absolute](https://private.test${approved})`,
    `![Thumb](${approved}/thumbnail)`, '<img src="https://example.test/file.png">',
    '![Remote](https://example.test/file.png)', 'Private /api/v1/agents/runs/private',
    'https://private.test/%2fapi%2fattachments%2ffile',
  ]) assert.throws(() => rewriteTicketPublicationBody(body, [file], target), body)
  assert.equal(rewriteTicketPublicationBody('Fixed the login error.', [file], target), 'Fixed the login error.')
})

test('frozen contract refuses duplicates, too many bytes and extra authority claims', () => {
  const draft = { publicationId: id(14), ticketId: authority.taskId, body: 'Fixed', awaitsAnswer: false,
    ownerUserId: authority.ownerUserId, organizationId: authority.organizationId, teamId: authority.teamId,
    projectId: authority.projectId, boardId: authority.boardId, agentId: authority.agentId, runId: id(15),
    threadId: authority.threadId, ticketWorkId: authority.workId, triggerId: authority.triggerId,
    sourceId: id(16), connectionId: id(17), provider: 'linear', externalIssueId: id(18),
    destinationHash: 'b'.repeat(64), basisHash: ticketPublicationBasisHash([], []), basis: [], privateSources: [], files: [file] }
  assert.ok(FrozenTicketCommentPublicationSchema.safeParse(draft).success)
  assert.equal(FrozenTicketCommentPublicationSchema.safeParse({ ...draft, effectiveUserId: id(1) }).success, false)
  assert.equal(FrozenTicketCommentPublicationSchema.safeParse({ ...draft, files: [file, file] }).success, false)
  const huge = Array.from({ length: 3 }, (_, n) => ({ ...file, originalId: id(n + 30),
    attachmentId: id(n + 40), sizeBytes: 4 * 1024 * 1024 }))
  assert.equal(FrozenTicketCommentPublicationSchema.safeParse({ ...draft, files: huge }).success, false)
})

test('provider Markdown formatting may normalize without changing approved text, structure or destinations', () => {
  assert.equal(publicationMarkdownEquivalent('**Fixed**\n\n- Login', '__Fixed__\n\n* Login'), true)
  assert.equal(publicationMarkdownEquivalent('![Login](https://uploads.linear.app/approved.png)',
    '![Login][proof]\n\n[proof]: https://uploads.linear.app/approved.png'), true)
  for (const changed of ['Changed', '**Fixed**\n\n- Logout', '<b>Fixed</b>',
    '**Fixed**\n\n* Login\n\n![Extra](https://example.test/private.png)']) {
    assert.equal(publicationMarkdownEquivalent('**Fixed**\n\n- Login', changed), false)
  }
  assert.equal(publicationMarkdownEquivalent('[Login](https://approved.test)', '[Login](https://other.test)'), false)
})
