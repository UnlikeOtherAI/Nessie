import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
import { submitMentionedRequest } from '../disclosure/fixture.mjs'
import { eventually } from '../agent-store-real/http.mjs'
import { RICH_ASK } from './model.mjs'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4zxDwHwAFoAJPtrD2LgAAAABJRU5ErkJggg=='

export const exerciseRichOutbox = async ({
  prisma, model, scope, userId, token, agent, room, page, change, capture, snap,
}) => {
  const config = loadConfig()
  const ring = resolveEncryptionKeyRing(config, process.env.NESSIE_AUTH_SECRET)
  const { organizationId, teamId } = scope
  const mailbox = await prisma.mailboxConnection.create({ data: {
    organizationId, teamId, createdByUserId: userId, label: 'Rush Tasting', status: 'active',
    address: 'brewery@example.test', username: 'brewery@example.test',
    imapHost: 'mail.example.test', imapPort: 993, imapSecurity: 'tls',
    smtpHost: 'mail.example.test', smtpPort: 465, smtpSecurity: 'tls',
    credential: { create: { secretCiphertext: sealSecret(ring, 'outbox-real-fixture',
      AT_REST_SECRET_PURPOSE.mailboxCredential) } },
  } })
  const privateAddress = 'robin@example.test'
  await prisma.mailboxConnection.create({ data: {
    organizationId, ownerUserId: userId, createdByUserId: userId, label: 'Robin', status: 'active',
    address: privateAddress, username: privateAddress, imapHost: 'mail.example.test', imapPort: 993,
    smtpHost: 'mail.example.test', smtpPort: 465, smtpSecurity: 'tls',
    credential: { create: { secretCiphertext: sealSecret(ring, 'private-outbox-fixture',
      AT_REST_SECRET_PURPOSE.mailboxCredential) } },
  } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId,
    mailboxConnectionId: mailbox.id, externalAccountId: mailbox.id, status: 'active', senderActivatedAt: new Date(),
    provider: 'email', address: mailbox.address, label: mailbox.label, monitorUserId: userId,
    grants: { create: { userId, role: 'manager', grantedByUserId: userId } },
  } })
  await change(`/api/v1/comms/endpoints/${endpoint.id}/agents/${agent.id}`, { mode: 'on_request' }, 'PUT', token)
  const form = new FormData()
  form.append('file', new Blob([Buffer.from(PNG, 'base64')], { type: 'image/png' }), 'brewery.png')
  const uploaded = await fetch(`${API_URL}/api/v1/knowledge/uploads`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, origin: ADMIN_URL }, body: form,
  })
  assert.equal(uploaded.status, 201, await uploaded.clone().text())
  const { data: attachment } = await uploaded.json()
  const space = await prisma.knowledgeSpace.create({ data: { ...scope, visibility: 'team',
    name: 'Tasting Documents', createdBy: userId } })
  const makePage = async (title, fields) => {
    const document = await prisma.knowledgePage.create({ data: { ...scope, visibility: 'team', spaceId: space.id,
      title, kind: fields.attachmentId ? 'file' : 'document', createdBy: userId } })
    const version = await prisma.knowledgePageVersion.create({ data: { pageId: document.id, versionNumber: 1,
      authorType: 'user', authorId: userId, ...fields } })
    return prisma.knowledgePage.update({ where: { id: document.id },
      data: { publishedVersionId: version.id, status: 'published' } })
  }
  const photo = await makePage('Fotka pivovaru', { attachmentId: attachment.id })
  const guide = await makePage('Tasting guide', { body: 'Join us for a brewery tasting.' })
  model.setRichFixture({ endpointId: endpoint.id, spaceId: space.id, picturePageId: photo.id, guidePageId: guide.id })
  await page.goto(`${ADMIN_URL}/channels/${room.id}`, { waitUntil: 'domcontentloaded' })
  await submitMentionedRequest(page, agent.id, 'Rush', RICH_ASK)
  const item = await eventually(async () => {
    const row = await prisma.outboxItem.findFirstOrThrow({ where: { endpointId: endpoint.id, status: 'to_review' } })
    assert.ok(row.body.includes(attachment.id))
    return row
  }, 180_000)
  assert.equal(await prisma.emailBodyImage.count({ where: { sourceAttachmentId: attachment.id } }), 1)
  assert.equal(await prisma.documentPublicLink.count({ where: { pageId: guide.id } }), 0)
  const showsPicture = () => eventually(async () => {
    const image = page.getByTestId('outbox-email').getByRole('img', { name: 'Fotka pivovaru', exact: true })
    assert.equal(await image.evaluate((node) => node.complete && node.naturalWidth > 0), true)
  })
  const [seen] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST'
      && new URL(response.url()).pathname === `/api/v1/comms/outbox/items/${item.id}/seen`),
    page.goto(`${ADMIN_URL}/comms/outbox/${item.id}`, { waitUntil: 'domcontentloaded' }),
  ])
  assert.equal(seen.status(), 200, 'opening the email must save the seen mark')
  const receipt = await prisma.outboxItemSeen.findUniqueOrThrow({
    where: { itemId_userId: { itemId: item.id, userId } },
  })
  assert.equal(receipt.seenContentVersion, item.contentVersion)
  await page.getByTestId('markdown-document-card').filter({ hasText: 'Tasting guide' })
    .getByText('When you send this, anyone with the link can open it.').waitFor()
  await showsPicture()
  await page.getByRole('combobox', { name: 'From', exact: true }).selectOption({ label: privateAddress })
  await eventually(async () => {
    const row = await prisma.outboxItem.findUniqueOrThrow({ where: { id: item.id } })
    assert.equal(row.emailSenderAddress, privateAddress)
    assert.equal(row.status, 'to_review')
  })
  await snap('outbox-private-from')
  // A late opt-out must reach the reviewer before any mail or public link leaves.
  const suppression = await prisma.newsletterSuppression.create({ data: {
    organizationId, teamId, email: item.recipientAddress, kind: 'unsubscribed', scopeKey: 'all',
  } })
  await page.getByRole('button', { name: 'Send email', exact: true }).click()
  await page.getByText('The address or number cannot be sent to.', { exact: true }).first().waitFor()
  const held = await prisma.outboxItem.findUniqueOrThrow({ where: { id: item.id } })
  assert.equal(held.status, 'to_review')
  assert.equal(held.sendKey, null)
  assert.equal(await prisma.documentPublicLink.count({ where: { pageId: guide.id } }), 0)
  await prisma.newsletterSuppression.delete({ where: { id: suppression.id } })
  await page.getByRole('button', { name: 'Send email', exact: true }).click()
  await eventually(async () => {
    const row = await prisma.outboxItem.findUniqueOrThrow({ where: { id: item.id } })
    assert.equal(row.status, 'sent')
  }, 60_000)
  const link = await prisma.documentPublicLink.findFirstOrThrow({ where: { pageId: guide.id, revokedAt: null } })
  const delivery = JSON.parse(await readFile(capture, 'utf8'))
  assert.equal(delivery.from, privateAddress)
  assert.equal(delivery.subject, 'A brewery tasting')
  assert.match(delivery.html, /<img src="cid:img-[a-f0-9-]+@nessie"[^>]*alt="Fotka pivovaru"/u)
  assert.ok(delivery.html.includes(link.token), 'the delivered document card uses the public link')
  assert.ok(delivery.decodedHtml.includes(link.token), 'the link survived MIME encoding and SMTP')
  assert.ok(delivery.raw.includes(`Content-ID: <${delivery.contentIds[0]}>`))
  await page.goto(`${ADMIN_URL}/comms/outbox/${item.id}?view=sent`, { waitUntil: 'domcontentloaded' })
  await showsPicture()
}
