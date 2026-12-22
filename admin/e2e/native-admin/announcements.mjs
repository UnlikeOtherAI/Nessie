import assert from 'node:assert/strict'

export async function checkAnnouncements({ page, tap, command, send, visible, notice, base, fixtures }) {
  const path = base + '/admin/advanced/announcements'
  const root = '/api/v1/billing-platform/platform/announcements'
  const id = '11111111-1111-4111-8111-111111111121'
  const imageUrl = '/api/news/' + id + '/image'
  let reads = 0
  let banner = null
  let articles = []
  const writes = []
  await page.route('**' + root + '**', route => {
    const request = route.request()
    const endpoint = new URL(request.url()).pathname.slice(root.length)
    const reply = data => route.fulfill({ json: { data } })
    if (!endpoint) {
      reads++
      return reply({ banner, articles })
    }
    if (endpoint === '/banner') {
      banner = request.postDataJSON()
      return reply(banner)
    }
    if (request.method() === 'DELETE') {
      assert.equal(endpoint, '/news/' + id)
      articles = []
      return reply({ ok: true })
    }
    const input = request.postDataJSON()
    writes.push({ endpoint, method: request.method(), input })
    articles = [{ ...input, id, publishedAt: input.published ? '2026-10-12T10:00:00Z' : null }]
    return reply(articles[0])
  })
  const submit = async (name, body) => {
    const action = await command(name)
    await send({ ...action, value: action.value + ':' + JSON.stringify(body) })
  }
  const upload = async () => {
    const attempt = await page.waitForFunction(id => window.probe.screen.sheet?.items.find(
      item => item.kind === 'newsImage' && item.fileId === id)?.selected, id)
    return attempt.jsonValue()
  }
  fixtures.access.operator = false
  await page.goto(path)
  await visible('denied')
  assert.equal(reads, 0)
  fixtures.access.operator = true
  await page.goto(path)
  await submit('text', { text: '  Our new app  ', link: '/projects' })
  await page.waitForFunction(() => window.probe.screen.items.some(item => item.id === 'text' && item.value.trim()))
  await tap('active')
  await page.waitForFunction(() => window.probe.screen.items.some(item => item.id === 'status' && item.label === 'Saved'))
  assert.deepEqual(banner, { text: 'Our new app', linkUrl: '/projects', active: true })
  await tap('tabs', 'news')
  await tap('new')
  const form = { header: 'First article', body: 'Welcome', 'imageUrl-0': '', youtube: '', published: 'true' }
  await submit('image-0', { picked: true })
  await submit('create', form)
  const first = await upload()
  assert.equal(writes[0].method, 'POST')
  assert.equal(writes[0].input.published, false)
  await submit('image-0', { attempt: first, imageUrl: '/api/news/another/image' })
  await notice('failure')
  await submit('create', form)
  const second = await upload()
  assert.notEqual(first, second)
  await submit('image-0', { attempt: first, imageUrl })
  await submit('image-0', { attempt: second })
  await notice('failure')
  await submit('create', form)
  const third = await upload()
  await submit('image-0', { attempt: third, imageUrl })
  await visible('saved')
  assert.deepEqual(writes.map(write => write.method), ['POST', 'PUT', 'PUT', 'PUT'])
  assert.deepEqual(writes.map(write => write.input.published), [false, false, false, true])
  assert.equal(writes.at(-1).input.imageUrl, imageUrl)
  await tap(id)
  await notice('header')
  assert.equal(new URL(page.url()).searchParams.get('article'), id)
  await tap('delete')
  await tap('cancel')
  await notice('header')
  assert.equal(articles.length, 1)
  await tap('delete')
  await tap('confirm')
  await visible('empty')
  assert.equal(articles.length, 0)
}
