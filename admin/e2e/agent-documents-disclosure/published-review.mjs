// The native Documents reader and Review writer, using real isolated HTTP and
// versioned storage. The owner holds the private source; the other reader does not.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createNativeKnowledgeProvider } from '../../../packages/knowledge/dist/index.js'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'

const request = async (token, path, body) => fetch(`${API_URL}${path}`, {
  body: body === undefined ? undefined : JSON.stringify(body),
  headers: { ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
  method: body === undefined ? 'GET' : 'POST',
})
const data = async (token, path, body) => {
  const response = await request(token, path, body)
  const result = await response.json()
  assert(response.ok, `${path}: ${response.status} ${JSON.stringify(result)}`)
  return result.data
}

export const seedPublishedReview = async ({ prisma, token, seed, agentId }) => {
  const me = await data(token, '/api/auth/me')
  const organizationId = me.context.organizationId
  const suffix = randomUUID().slice(0, 8)
  const password = `document-reader-${suffix}`
  const email = `document-reader-${suffix}@example.test`
  const reader = await data(token, '/api/v1/identity/users', { email, password, displayName: 'Published document reader', role: 'member' })
  await prisma.teamMember.upsert({ where: { teamId_userId: { teamId: seed.team.id, userId: reader.id } },
    update: {}, create: { teamId: seed.team.id, userId: reader.id } })
  await prisma.projectMember.upsert({ where: { projectId_userId: { projectId: seed.project.id, userId: reader.id } },
    update: {}, create: { projectId: seed.project.id, userId: reader.id } })
  const readerSession = await data(null, '/api/auth/session', { email, password })
  const privateChannel = await prisma.channel.create({ data: {
    organizationId, teamId: seed.team.id, projectId: seed.project.id, visibility: 'private',
    label: `Private source ${suffix}`, slug: `private-source-${suffix}`, members: { create: { userId: me.user.id } },
  } })
  const provider = createNativeKnowledgeProvider(prisma)
  const space = await provider.createSpace({
    organizationId, teamId: seed.team.id, projectId: seed.project.id,
    createdBy: me.user.id, name: `Project decisions ${suffix}`, visibility: 'project',
  })
  const publicCaption = `Public decisions ${suffix}`
  const baseline = await provider.createPage({
    organizationId, teamId: seed.team.id, projectId: seed.project.id, spaceId: space.id,
    createdBy: me.user.id, authorId: me.user.id, authorType: 'user', title: publicCaption,
    body: `<h1>${publicCaption}</h1><p>The launch is Friday.</p>`,
  })
  const published = await provider.publishPage({ organizationId, pageId: baseline.id, actorUserId: me.user.id })
  const secret = `Private comet ${suffix}`
  const drafted = await provider.updatePage(baseline.id, {
    organizationId, authorId: agentId, authorType: 'agent', title: `${secret} title`,
    summary: `${secret} summary`, labels: [secret], body: `<h1>${secret}</h1><p>A private pending decision.</p>`,
    basisScopes: [{ scopeType: 'channel', scopeId: privateChannel.id }],
    disclosureSources: [{ sourceChannelId: privateChannel.id, sourceAuthorUserId: null }],
  })
  assert(published?.publishedVersionId && drafted?.latestVersion)
  return { agentId, organizationId, pageId: baseline.id, provider, publicCaption, secret,
    publishedVersionId: published.publishedVersionId, draftVersionId: drafted.latestVersion.id,
    ownerId: me.user.id, privateChannelId: privateChannel.id,
    spaceId: space.id, token, readerId: reader.id, readerToken: readerSession.token }
}

export const assertPublishedHttp = async fixture => {
  const { readerToken, pageId, spaceId, secret } = fixture
  const projected = await data(readerToken, `/api/v1/knowledge/pages/${pageId}`)
  assert.equal(projected.publishedReadOnly, true)
  assert.equal(projected.latestVersion.id, fixture.publishedVersionId)
  assert.equal(projected.title, fixture.publicCaption)
  assert(!JSON.stringify(projected).includes(secret))
  const listed = await data(readerToken, `/api/v1/knowledge/spaces/${spaceId}/pages`)
  assert(listed.some(page => page.id === pageId && page.title === fixture.publicCaption))
  assert(!JSON.stringify(listed).includes(secret))
  const searched = await data(readerToken, '/api/v1/knowledge/search', { query: 'launch', mode: 'keyword', spaceId })
  assert(JSON.stringify(searched).includes(pageId))
  assert(!JSON.stringify(searched).includes(secret))
  for (const suffix of ['versions', 'annotations', 'info', 'backlinks', 'attachments']) {
    const response = await request(readerToken, `/api/v1/knowledge/pages/${pageId}/${suffix}`)
    assert.equal(response.status, 403, `${suffix} must not expose private retained metadata`)
    assert(!(await response.text()).includes(secret))
  }
  const published = await request(readerToken, `/api/v1/knowledge/pages/${pageId}/publish`, {
    expectedVersionId: fixture.draftVersionId,
  })
  assert(!published.ok, 'published-only reading does not grant publication authority')
}

const openReader = async (browser, fixture, token, width) => {
  const page = await browser.newPage({ viewport: { width, height: 844 } })
  page.setDefaultNavigationTimeout(120_000)
  await page.addInitScript(value => localStorage.setItem('nessie.admin.token', value), token)
  await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${fixture.spaceId}?pageId=${fixture.pageId}`,
    { waitUntil: 'domcontentloaded' })
  return page
}

export const publishedReviewFlow = async ({ browser, fixture, screenshots, prisma }) => {
  await assertPublishedHttp(fixture)
  for (const width of [1280, 390]) {
    const reader = await openReader(browser, fixture, fixture.readerToken, width)
    await reader.locator('.kb-reader').getByText(width === 1280 ? 'The launch is Friday.' : 'The launch is Monday.',
      { exact: true }).waitFor()
    await reader.waitForFunction(() => {
      const content = document.querySelector('.kb-reader')
      const bounds = content?.getBoundingClientRect()
      return content && !content.closest('[inert]') && bounds.left >= 0 && bounds.right <= innerWidth + 1
    })
    assert(!(await reader.content()).includes(fixture.secret), 'the native reader has no private caption or pending text')
    for (const name of ['Review changes', 'Publish', 'Edit', 'History', 'Add attachment']) {
      assert.equal(await reader.getByRole('button', { name, exact: true }).count(), 0,
        `published-only reader withholds ${name}`)
    }
    await reader.screenshot({ path: `${screenshots}/published-reader-${width}.png`, fullPage: true })
    await reader.close()

    const owner = await openReader(browser, fixture, fixture.token, width)
    await owner.locator('.kb-reader').getByText('A private pending decision.', { exact: true }).waitFor()
    await owner.getByRole('button', { name: 'Review changes', exact: true }).click()
    await owner.locator('.kb-reader pre').getByText('+ Private comet', { exact: false }).waitFor()
    await owner.screenshot({ path: `${screenshots}/owner-review-${width}.png`, fullPage: true })
    if (width === 1280) {
      // Advance storage after the displayed diff, without changing that browser's
      // reviewed version. The real button must send the version it displayed.
      const newer = await fixture.provider.updatePage(fixture.pageId, {
        organizationId: fixture.organizationId, authorId: fixture.agentId, authorType: 'agent',
        baseVersionId: fixture.publishedVersionId,
        body: `<h1>${fixture.publicCaption}</h1><p>The launch is Monday.</p>`,
      })
      assert(newer?.latestVersion)
      const sent = owner.waitForRequest(request => request.method() === 'POST'
        && request.url().endsWith(`/pages/${fixture.pageId}/publish`))
      const response = owner.waitForResponse(response => response.request().method() === 'POST'
        && response.url().endsWith(`/pages/${fixture.pageId}/publish`))
      await owner.getByRole('button', { name: 'Publish', exact: true }).last().click()
      assert.deepEqual((await sent).postDataJSON(), { expectedVersionId: fixture.draftVersionId })
      assert.equal((await response).status(), 409, 'superseded review conflicts without publishing unseen content')
      assert.equal((await fixture.provider.getPage(fixture.organizationId, fixture.pageId)).publishedVersionId,
        fixture.publishedVersionId)
      assert.equal(await prisma.knowledgePageVersion.count({ where: { pageId: fixture.pageId } }), 3)
      await owner.reload({ waitUntil: 'domcontentloaded' })
      await owner.locator('.kb-reader').getByText('The launch is Monday.', { exact: true }).waitFor()
      const currentRequest = owner.waitForRequest(request => request.method() === 'POST'
        && request.url().endsWith(`/pages/${fixture.pageId}/publish`))
      const currentResponse = owner.waitForResponse(response => response.request().method() === 'POST'
        && response.url().endsWith(`/pages/${fixture.pageId}/publish`))
      await owner.getByRole('button', { name: 'Publish', exact: true }).last().click()
      assert.deepEqual((await currentRequest).postDataJSON(), { expectedVersionId: newer.latestVersion.id })
      assert.equal((await currentResponse).status(), 200)
      assert.equal((await fixture.provider.getPage(fixture.organizationId, fixture.pageId)).publishedVersionId,
        newer.latestVersion.id)
      // Restore a private pending successor through the normal version writer,
      // so the phone independently proves the same public/owner distinction.
      await fixture.provider.updatePage(fixture.pageId, {
        organizationId: fixture.organizationId, authorId: fixture.agentId, authorType: 'agent',
        body: `<h1>${fixture.secret}</h1><p>A private pending decision.</p>`,
        basisScopes: [{ scopeType: 'channel', scopeId: fixture.privateChannelId }],
        disclosureSources: [{ sourceChannelId: fixture.privateChannelId, sourceAuthorUserId: null }],
      })
    }
    await owner.close()
  }
}
