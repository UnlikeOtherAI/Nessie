import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { KnowledgePageSummarySchema } from '@nessie/schemas'

export const CREATION_SPACE = '73000000-0000-4000-8000-000000000001'
export const CREATION_FOLDER = '73000000-0000-4000-8000-000000000002'
const id = (n) => `73000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const canonical = (value) => value === null || typeof value !== 'object' ? JSON.stringify(value)
  : Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`

/** Synthetic server effects survive the browser reload; unknown outcomes never delete them. */
export const createCreationTransport = ({ space, version, now, json, readBody }) => {
  const pages = new Map(), receipts = new Map(), grantIds = new Map()
  const counts = { creates: 0, updates: 0, moves: 0, publications: 0 }
  const state = { lose: null, deleted: false, requests: [], counts, reviews: [], grants: [] }
  const folder = { id: CREATION_FOLDER, spaceId: CREATION_SPACE, title: 'Research folder', kind: 'folder',
    parentPageId: null, labels: [], revision: 0, status: 'draft', position: 0,
    latestVersion: null, publishedVersion: null, publishedVersionId: null, createdAt: now, updatedAt: now,
    projectId: space.projectId, visibility: 'project', sensitivityTier: 'normal',
    sourceRef: '', visibilityReason: '', policyChainTrace: [] }
  const error = (response, status, code) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ error: { code, message: code } }))
  }
  const finish = (response, page, step) => {
    if (state.lose === step) { state.lose = null; response.destroy(); return }
    json(response, page)
  }
  const summary = page => KnowledgePageSummarySchema.parse({
    ...page, organizationId: space.organizationId, projectId: space.projectId,
    taskId: null, createdBy: version.authorId, deletedAt: null, childPageIds: [],
    summary: page.summary ?? null, metadata: page.metadata ?? null,
    latestVersion: page.latestVersion
      ? { ...page.latestVersion, body: null, bodyRef: null, changeComment: null } : null,
    publishedVersion: page.publishedVersion
      ? { ...page.publishedVersion, body: null, bodyRef: null, changeComment: null } : null,
  })
  const handle = async (request, response, path) => {
    const exactId = /^\/api\/knowledge-base\/directory\/pages\/([^/]+)$/.exec(path)?.[1]
    if (exactId && pages.has(exactId)) {
      json(response, { page: summary(pages.get(exactId)), listInSpace: true, shared: null,
        home: { spaceId: CREATION_SPACE, spaceName: space.name, rootKind: 'project', projectId: space.projectId,
          projectName: 'Research', ownerAgentId: null, parentPath: [] } })
      return true
    }
    if (path === `/api/knowledge-base/spaces/${CREATION_SPACE}/page-summaries`) {
      json(response, [folder, ...pages.values()].map(summary))
      return true
    }
    if (path === `/api/knowledge-base/spaces/${CREATION_SPACE}`) {
      json(response, { ...space, id: CREATION_SPACE, name: 'Recovery documents' }); return true
    }
    const receiptMatch = path.match(new RegExp(`^/api/knowledge-base/spaces/${CREATION_SPACE}/page-creations/([^/]+)$`))
    if (receiptMatch) {
      state.requests.push({ method: 'GET', key: receiptMatch[1] })
      const creation = receipts.get(receiptMatch[1])
      if (!creation) error(response, 404, 'KNOWLEDGE_CREATION_NOT_FOUND')
      else if (state.deleted) error(response, 410, 'KNOWLEDGE_CREATION_GONE')
      else json(response, { creation, page: pages.get(creation.pageId) })
      return true
    }
    if (path === `/api/knowledge-base/spaces/${CREATION_SPACE}/pages`) {
      if (request.method === 'GET') json(response, [folder, ...pages.values()])
      else {
        const body = await readBody(request), key = request.headers['idempotency-key']
        assert(key, 'Creation must carry its durable key')
        state.requests.push({ method: 'POST', key, body })
        let receipt = receipts.get(key)
        if (!receipt) {
          counts.creates++
          const pageId = id(100 + counts.creates), versionId = id(200 + counts.creates)
          const page = { ...folder, id: pageId, kind: 'document', ...body, revision: 0,
            summary: null, metadata: null, latestVersion: { ...version, id: versionId, pageId,
              body: body.body, changeComment: body.changeComment ?? null, versionNumber: 1 } }
          const content = { ...body }; delete content.parentPageId; delete content.position
          receipt = { key, pageId, contentHash: createHash('sha256').update(canonical(content)).digest('hex'),
            parentPageId: body.parentPageId ?? null, createdRevision: 0, createdVersionId: versionId }
          receipts.set(key, receipt); pages.set(pageId, page)
        }
        finish(response, pages.get(receipt.pageId), 'create')
      }
      return true
    }
    const disclosure = path.match(/^\/api\/knowledge-base\/pages\/([^/]+)\/project-body-disclosure$/)
    if (disclosure && pages.has(disclosure[1])) {
      const page = pages.get(disclosure[1])
      if (request.method === 'GET') {
        const review = { pageId: page.id, versionId: page.publishedVersionId,
          versionNumber: page.publishedVersion.versionNumber, projectId: space.projectId, projectName: 'Research',
          body: page.publishedVersion.body, contentHash: 'a'.repeat(64), basisHash: 'b'.repeat(64),
          grantId: grantIds.get(page.id) ?? null }
        state.reviews.push(review); json(response, review)
      } else {
        const body = await readBody(request), review = state.reviews.at(-1)
        assert.deepEqual(body, { versionId: review.versionId, projectId: review.projectId,
          contentHash: review.contentHash, basisHash: review.basisHash })
        state.grants.push(body); grantIds.set(page.id, id(800 + state.grants.length))
        json(response, { id: grantIds.get(page.id) })
      }
      return true
    }
    const match = path.match(/^\/api\/knowledge-base\/pages\/([^/]+)(?:\/(move|publish))?$/)
    const page = match && pages.get(match[1])
    if (!page) return false
    if (request.method === 'GET') { json(response, page); return true }
    const body = await readBody(request)
    state.requests.push({ method: request.method, pageId: page.id, body, headers: request.headers })
    if ((match[2] !== 'publish' || request.headers['if-match'] !== undefined)
      && request.headers['if-match'] !== String(page.revision)) {
      error(response, 409, 'KNOWLEDGE_PAGE_REVISION_CONFLICT'); return true
    }
    if (match[2] === 'move') {
      assert.equal('position' in body, false)
      counts.moves++; page.parentPageId = body.parentPageId; page.revision++
      finish(response, page, 'move')
    } else if (match[2] === 'publish') {
      assert.equal(body.expectedVersionId, page.latestVersion.id)
      if (page.publishedVersionId !== body.expectedVersionId) counts.publications++
      assert.deepEqual(Object.keys(body), ['expectedVersionId'])
      page.publishedVersionId = body.expectedVersionId; page.publishedVersion = page.latestVersion; page.status = 'published'
      finish(response, page, 'publish')
    } else {
      assert.equal('parentPageId' in body, false)
      counts.updates++; Object.assign(page, body); page.revision++
      page.latestVersion = { ...page.latestVersion, id: id(300 + counts.updates), body: body.body,
        changeComment: body.changeComment ?? null, versionNumber: page.latestVersion.versionNumber + 1 }
      finish(response, page, 'update')
    }
    return true
  }
  return { state, handle, pages }
}
