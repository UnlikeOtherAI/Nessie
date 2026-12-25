// Fills the server of `run.mjs` with something for every screen that draws or edits: a document, a drawing, a
// wireframe, a website folder, spreadsheets, recordings, charts, a ticket with a file, and messages about them.
// Everything goes through the routes the apps call. `ffmpeg` makes the picture and the recordings.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { starterWireframe } from '../../../packages/schemas/src/wireframe-starter.ts'
import { SIGN_IN_CODE } from '../tablet-native/sign-in.mjs'

const ORIGIN = 'http://127.0.0.1:' + (process.env.TABLET_NATIVE_PORT || 6517)
let bearer = ''

async function call(method, path, body) {
  const form = body instanceof FormData
  const answer = await fetch(ORIGIN + path, {
    method,
    headers: { ...(bearer ? { authorization: 'Bearer ' + bearer } : { 'x-nessie-session-client': 'native-ios' }),
      ...(body && !form ? { 'content-type': 'application/json' } : {}) },
    body: form ? body : body && JSON.stringify(body),
  })
  const text = await answer.text()
  if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 500)}`)
  return text ? JSON.parse(text).data : null
}
const get = path => call('GET', path)
const post = (path, body) => call('POST', path, body)
const file = (name, type, bytes) => {
  const form = new FormData()
  form.set('file', new Blob([bytes], { type }), name)
  return form
}

const folder = mkdtempSync(join(tmpdir(), 'nessie-live-'))
const made = (name, ...how) => {
  const path = join(folder, name)
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...how, path])
  return readFileSync(path)
}
const tone = seconds => ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`]
const moving = (size, seconds) => ['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=24:duration=${seconds}`]
const picture = made('team.png', '-f', 'lavfi', '-i', 'testsrc2=size=1200x800', '-frames:v', '1')
const song = made('jingle.mp3', ...tone(20))
const film = made('demo.mp4', ...moving('640x360', 20), ...tone(20), '-pix_fmt', 'yuv420p', '-shortest')
rmSync(folder, { recursive: true })

const FLOWCHART = `\`\`\`mermaid
flowchart TD
  subgraph intake [Intake]
    A[Request arrives] --> B{Complete?}
  end
  subgraph work [Work]
    C[Plan] --> D[Build]
    D -->|needs a fix| C
  end
  B -->|yes| C
  B -.->|no, ask again| A
  D ==> E((Done))
\`\`\``
const DOCUMENT = `# Launch plan

The **launch** is on *Friday*. Read the [guide](https://example.com/guide) first and call \`npm start\`.

## Steps

1. Write the text
2. Check the numbers
   - Prices
   - Dates

- [x] Book the room
- [ ] Send the invitation

> Nobody has to do everything alone.

| Item | Cost | Owner |
| --- | ---: | --- |
| Room | 120 | Ada |
| Food | 340 | Bruno |

\`\`\`ts
const total = 120 + 340
\`\`\`

${FLOWCHART}

The last paragraph is here for the notes on a passage.
`
const UNKNOWN = `# Notes with unusual formatting

A first paragraph.[^1]

<details><summary>More</summary>

Hidden words.

</details>

[^1]: The footnote.
`
const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Spring offer</title>
<link rel="stylesheet" href="assets/site.css">
<style>.card { padding: 16px; background: #fff; border: 1px solid #d8dee6; border-radius: 12px }</style></head>
<body>
  <header><h1>Spring offer</h1><p>Three rooms with <b>breakfast</b>. <a href="#prices">Prices</a></p></header>
  <img src="assets/team.png" alt="Our team" width="320">
  <main><div class="card"><strong>128</strong> visits</div><div class="card"><strong>42</strong> bookings</div></main>
  <details><summary>What is included?</summary><p>Breakfast, parking and a late start.</p></details>
  <h2 id="prices">Prices</h2>
  <table><tr><th>Room</th><th>Price</th></tr><tr><td>Small</td><td>80</td></tr><tr><td>Large</td><td>120</td></tr></table>
  <p><a href="contact.html">Contact us</a></p>
</body></html>
`
const CSS = `body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1f2933; background: #f6f7f9 }
header { padding: 32px 24px; background: #0f4c5c; color: #fff } header a { color: #ffd166 }
main { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); padding: 24px }
`
const DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8ecae6"/>
    <stop offset="1" stop-color="#fff"/></linearGradient></defs>
  <rect width="320" height="200" fill="url(#sky)"/><circle cx="250" cy="50" r="24" fill="#ffb703"/>
  <path d="M0 150 Q80 90 160 150 T320 150 V200 H0 Z" fill="#2a9d8f"/>
  <text x="24" y="40" font-size="20" fill="#023047">Harbour</text>
</svg>`
const BLURRED = DRAWING.replace('<defs>', '<defs><filter id="soft"><feGaussianBlur stdDeviation="3"/></filter>')
  .replace('<circle', '<circle filter="url(#soft)"')
const SALES = ['month,north,south', ...['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'].map((name, at) =>
  `2026-0${at + 1}-01,${120 + at * 17},${90 + (at * 37) % 60}`)].join('\n')
const LONG = ['Number,Name,Amount', ...Array.from({ length: 10_000 }, (_, at) =>
  `${at + 1},Row ${at + 1},${(at * 7919) % 1000}`)].join('\n')

const step = async (name, run) => {
  try {
    const value = await run()
    console.log('made   ' + name)
    return value
  } catch (error) {
    console.log('FAILED ' + name + ': ' + error.message)
    process.exitCode = 1
    return null
  }
}

bearer = (await post('/api/auth/debug-login/redeem', { token: SIGN_IN_CODE })).token
const [project] = await get('/api/v1/tasks/projects')
const space = await post('/api/v1/knowledge/spaces', { name: 'Launch files', projectId: project.id })
const pages = `/api/v1/knowledge/spaces/${space.id}/pages`
const files = (parent = '') => `/api/v1/knowledge/spaces/${space.id}/files` + (parent && '?parentPageId=' + parent)
const upload = (name, type, bytes) => post('/api/v1/knowledge/uploads', file(name, type, bytes))

await step('document', () => post(pages, { title: 'Launch plan', body: DOCUMENT }))
await step('document with unusual formatting', () => post(pages, { title: 'Unusual notes', body: UNKNOWN }))
await step('wireframe', () => post(pages, { title: 'Website sketch', kind: 'package', body: JSON.stringify(
  starterWireframe({ title: 'Website sketch', home: 'Home', about: 'About', footer: 'Shared footer' })) }))
await step('website folder', async () => {
  const site = await post(pages, { title: 'Website', kind: 'folder' })
  const assets = await post(pages, { title: 'assets', kind: 'folder', parentPageId: site.id })
  await post(files(assets.id), file('site.css', 'text/css', CSS))
  await post(files(assets.id), file('team.png', 'image/png', picture))
  await post(files(site.id), file('contact.html', 'text/html',
    '<!DOCTYPE html><html><body><h1>Contact</h1><p><a href="index.html">Back</a></p></body></html>'))
  await post(files(site.id), file('index.html', 'text/html', PAGE))
})
for (const [name, type, bytes] of [
  ['harbour.svg', 'image/svg+xml', DRAWING], ['blurred.svg', 'image/svg+xml', BLURRED],
  ['team.png', 'image/png', picture], ['jingle.mp3', 'audio/mpeg', song], ['demo.mp4', 'video/mp4', film],
  ['sales.csv', 'text/csv', SALES], ['long.csv', 'text/csv', LONG],
]) await step(name, () => post(files(), file(name, type, bytes)))
await step('empty spreadsheet', () => post(`/api/v1/knowledge/spaces/${space.id}/spreadsheets`, { title: 'Budget' }))

await step('charts', async () => {
  const source = await post('/api/v1/integrations/dashboard-sources/import',
    { name: 'Sales', projectId: project.id, format: 'csv', content: SALES })
  const sourceId = source.id ?? source.sourceId
  const board = await post('/api/v1/integrations/dashboards', { title: 'Sales', projectId: project.id })
  const series = [{ key: 'north', label: 'North' }, { key: 'south', label: 'South' }]
  const add = definition => post(`/api/v1/integrations/dashboards/${board.id}/widgets`,
    { schemaVersion: 1, sourceId, ...definition })
  await add({ kind: 'timeseries', presentation: { title: 'Sales by month' }, binding: { x: 'month', series } })
  await add({ kind: 'bar', presentation: { title: 'North and South' }, binding: { category: 'month', series } })
  await add({ kind: 'table', presentation: { title: 'All rows' },
    binding: { columns: ['month', 'north', 'south'].map(key => ({ key, label: key })) } })
})
await step('ticket with a file', async () => {
  const task = await post('/api/v1/tasks', { title: 'Check the harbour drawing', projectId: project.id,
    detail: 'Look at the **drawing** and answer below.' })
  const attachment = await upload('harbour.svg', 'image/svg+xml', DRAWING)
  const photo = await upload('team.png', 'image/png', picture)
  await post(`/api/v1/tasks/${task.id}/comments`, { body: 'Here are both files.',
    attachmentIds: [attachment.id, photo.id] })
})
await step('messages', async () => {
  // The first in the list is the talk with the personal assistant, which would answer.
  const channel = (await get('/api/v1/messaging/channels')).find(each => each.type === 'standard')
  const say = body => post(`/api/v1/messaging/threads/${channel.defaultThreadId}/messages`,
    { clientMessageId: randomUUID(), ...body })
  await say({ content: 'The plan as a drawing:\n\n' + FLOWCHART })
  await say({ content: 'Our team:\n\n```mermaid\nflowchart TD\n  lead[Lead] --> text[Writer]\n  '
    + 'lead --> check[Checker]\n  text -.->|for this week| check\n```' })
  const recordings = []
  for (const [name, type, bytes] of [['jingle.mp3', 'audio/mpeg', song], ['demo.mp4', 'video/mp4', film],
    ['team.png', 'image/png', picture]]) recordings.push((await upload(name, type, bytes)).id)
  await say({ content: 'A song, a film and a picture.', attachmentIds: recordings })
  await say({ content: `The files are in ${ORIGIN}/knowledge-base/spaces/${space.id}` })
})
