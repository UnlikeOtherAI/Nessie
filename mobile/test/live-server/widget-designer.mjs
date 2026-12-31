// Stands in for the model behind the widget designer (docs/standards/home-widgets.md) and passes every other request
// to the stand-in chat model. The first wish draws a widget of the person's own tickets, a later one makes it blue:
// the server checks both and reads their values as it does for a real model.
import { createServer } from 'node:http'

const text = (words, look = {}) => ({ type: 'text', text: words, lines: 1, ...look })
const head = { type: 'row', spacing: 6, align: 'center', children: [
  { type: 'icon', name: 'checkmark.circle', size: 14 },
  text('My tickets', { size: 13, weight: 'semibold', opacity: 0.8 })] }
const list = (max, size) => ({ type: 'list', source: 'mine', max, spacing: 8,
  row: { type: 'row', spacing: 8, align: 'center', link: '{{row.path}}', children: [
    { type: 'layer', width: 4, height: 18, fill: '#F6C453', radius: 2, children: [] },
    text('{{row.title}}', { size, weight: 'medium' })] },
  empty: text('Nothing is waiting for you', { size: 14, opacity: 0.8, lines: 2 }) })
const face = children => ({ type: 'column', align: 'start', spacing: 8, padding: 16, grow: true, children })
const count = size => text('{{mine.count}}', { size, weight: 'bold', font: 'rounded' })
const spacer = { type: 'spacer' }
const button = (name, label, link) => ({ type: 'row', spacing: 6, align: 'center', justify: 'center', grow: true,
  height: 40, fill: '#FFFFFF2E', radius: 14, link,
  children: [{ type: 'icon', name, size: 14 }, text(label, { size: 13, weight: 'semibold' })] })
const buttons = { type: 'row', spacing: 8, children: [
  button('square.and.pencil', 'Message', '/channels/new'), button('plus', 'Ticket', '/compose/ticket')] }

const DESIGN = {
  version: 1, name: 'Tickets over the hills', description: 'Open tickets that are mine', ink: '#FFFFFF',
  link: '/projects',
  background: { color: '#1F5B4C', gradient: { to: '#0B2A2B', angle: 90 }, layers: [
    { type: 'drawing', svg: '<svg viewBox="0 0 400 200" preserveAspectRatio="none">'
      + '<path d="M0 120 L90 60 L170 130 L250 50 L400 140 V200 H0Z" fill="#2F7D68" opacity=".6"/>'
      + '<path d="M0 165 C90 130 190 180 280 150 S380 150 400 160 V200 H0Z" fill="#0F3B36"/></svg>' }] },
  data: [{ id: 'mine', tool: 'my_tickets', arguments: {},
    rows: { at: 'tickets', columns: { title: 'title', path: 'path' }, max: 7 } }],
  sample: { mine: { rows: [{ title: 'Write the price list', path: '/projects' },
    { title: 'Call the printer', path: '/projects' }] } },
  layouts: {
    small: face([head, spacer, count(44)]),
    medium: face([head, list(1, 14), spacer, buttons]),
    large: face([head, count(52), list(5, 15), spacer, buttons]),
  },
}

const callOf = messages => {
  const setUp = messages.some(({ role, content }) => role === 'system' && String(content).includes('The widget now'))
  return setUp
    ? ['widget_change', { changes: [{ path: '/background/color', value: '#1D4ED8' },
      { path: '/background/gradient', value: { to: '#0B1B4D', angle: 90 } }] }]
    : ['widget_set', { design: DESIGN }]
}

const readBody = async incoming => {
  const chunks = []
  for await (const chunk of incoming) chunks.push(chunk)
  return Buffer.concat(chunks)
}

/** `chat` is the address of the other stand-in, without a path. */
export const startWidgetDesigner = async chat => {
  const server = createServer(async (incoming, response) => {
    try {
      const body = await readBody(incoming)
      const asked = body.length ? JSON.parse(body) : {}
      if (!asked.tools?.some(tool => tool.function?.name === 'widget_set')) {
        const answer = await fetch(chat + incoming.url, { method: incoming.method,
          headers: { 'content-type': 'application/json', authorization: incoming.headers.authorization ?? '' },
          ...(body.length ? { body } : {}) })
        response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json' })
        for await (const chunk of answer.body ?? []) response.write(chunk)
        return response.end()
      }
      const done = asked.messages.at(-1)?.role === 'tool'
      const [name, args] = callOf(asked.messages)
      const delta = done ? { content: 'Here it is. Say what should be different.' }
        : { tool_calls: [{ index: 0, id: 'call-1', type: 'function',
          function: { name, arguments: JSON.stringify(args) } }] }
      const part = (change, finish) => 'data: ' + JSON.stringify({ id: 'widget', object: 'chat.completion.chunk',
        model: asked.model, choices: [{ index: 0, delta: change, finish_reason: finish }] }) + '\n\n'
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(part({ role: 'assistant', ...delta }, null))
      response.write(part({}, done ? 'stop' : 'tool_calls'))
      response.end('data: [DONE]\n\n')
    } catch (error) {
      console.error('[widget designer]', error)
      if (response.headersSent) response.destroy()
      else response.writeHead(502).end()
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }),
  }
}
