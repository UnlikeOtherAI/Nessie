import assert from 'node:assert/strict'

export async function checkSkills({ page, tap, visible, notice, fixtures, command, send, base }) {
  const root = '/api/v1/agents/platform-skills'
  const path = base + '/admin/advanced/skills'
  const id = n => '55555555-5555-4555-8555-' + String(n).padStart(12, '0')
  const createdAt = '2026-12-15T11:00:00Z'
  const category = { id: id(1), name: 'Writing', slug: 'writing', position: 1, revision: 1, archivedAt: null }
  const skill = { id: id(2), slug: 'proof', name: 'Proofreader', description: 'Proofread a draft.',
    category: category.name, categoryId: category.id, origin: 'nessie', source: null, defaultLoadMode: null,
    currentDigest: null, latestReview: null, publishedReleaseId: null, revision: 4, createdAt, updatedAt: createdAt }
  const version = { id: id(4), pageId: id(3), versionNumber: 2, body: 'Use [examples](examples.md)',
    authorType: 'user', authorId: id(8), changeComment: null, createdAt }
  const previous = { ...version, id: id(5), versionNumber: 1, body: 'Original' }
  const document = { id: id(3), skillId: skill.id, parentPageId: null, kind: 'document', title: 'SKILL.md',
    path: 'SKILL.md', status: 'draft', revision: 7, publishedVersionId: null, latestVersion: version,
    publishedVersion: null, createdAt, updatedAt: createdAt }
  const example = { ...document, id: id(6), title: 'examples.md', path: 'examples.md' }
  const reads = []
  const writes = []
  const reply = (route, data) => route.fulfill({ json: { data } })
  await page.route('**' + root + '**', route => {
    const request = route.request()
    const part = new URL(request.url()).pathname.slice(root.length)
    if (request.method() === 'GET') {
      reads.push(part)
      if (!part) return reply(route, [skill])
      if (part === '/categories') return reply(route, [category])
      if (part.endsWith('/check')) return reply(route, { digest: 'abc', review: null })
      if (part.endsWith('/versions')) return reply(route, [version, previous])
      if (part.endsWith('/pages')) return reply(route, [document, example])
      if (part.endsWith('/' + document.id)) return reply(route, document)
      if (part.endsWith('/' + skill.id)) return reply(route, skill)
    }
    writes.push({ part, body: request.postDataJSON() })
    if (part.endsWith('/restore')) {
      document.latestVersion = { ...previous, id: id(10), versionNumber: 3 }
      document.revision++
      return reply(route, document)
    }
    return route.fulfill({ status: 409, json: { error: { code: 'CONFLICT', message: 'Changed' } } })
  })
  fixtures.access.operator = false
  await page.goto(path + '/' + skill.id)
  await visible('denied')
  assert.equal(reads.length, 0)
  fixtures.access.operator = true
  await page.goto(path)
  await visible(skill.id)
  await tap('categories')
  await notice('new-0')
  await tap('close')
  await tap('import')
  await notice('commit')
  await tap('cancel')
  await tap(skill.id)
  await visible(document.id)
  assert.equal(await page.evaluate(() => window.probe.screen.items.find(row => row.id === 'publish').disabled), true)
  await tap(document.id)
  await visible('ref-' + example.id)
  await tap('archive')
  await notice('warning')
  await tap('cancel')
  await tap('history')
  await notice('versions')
  await tap('versions', previous.id)
  await tap('restore')
  await page.waitForFunction(() => !window.probe.screen.sheet &&
    window.probe.screen.items.some(row => row.id === 'body' && row.value === 'Original'))
  assert.deepEqual(writes, [{ part: '/' + skill.id + '/pages/' + document.id + '/restore',
    body: { versionId: previous.id, revision: 7 } }])
  await tap('edit')
  const action = await command('save')
  const form = { title: 'SKILL.md', body: 'Keep my draft', comment: 'Correction' }
  await send({ ...action, value: action.value + ':' + JSON.stringify(form) })
  await visible('failure')
  assert.equal(writes.at(-1).body.revision, 8)
  assert.equal(writes.at(-1).body.body, form.body)
  assert.equal(await page.evaluate(() => window.probe.screen.items.find(row => row.id === 'body').value), form.body)
}
