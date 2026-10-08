import { createMailFixtures } from '../connected-mail/fixtures.mjs'
import { progressTodo, todoAgentId, todoId } from '../../test/todo-progress-fixture.ts'

/** Only the authorized API/socket boundaries are doubled; the production card runs unchanged. */
export const installTodoProgressFixture = async (context) => {
  const shell = createMailFixtures()
  let record = progressTodo(['completed', 'running', 'pending', 'pending', 'pending'], 4)
  let reads = 0
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'todo-progress-fixture')
    const sockets = []
    class FixtureSocket extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3
      readyState = 1
      constructor() {
        super(); sockets.push(this)
        queueMicrotask(() => this.dispatchEvent(new Event('open')))
      }
      close() { this.readyState = 3; this.dispatchEvent(new Event('close')) }
      send() {}
    }
    window.WebSocket = FixtureSocket
    window.__todoProgressEvent = (event, data) => {
      const frame = { type: 'event', event, data, ts: new Date().toISOString() }
      for (const socket of sockets.filter(candidate => candidate.readyState === 1)) {
        socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) }))
      }
    }
  })
  await context.route('**/api/**', async (route, request) => {
    const path = new URL(request.url()).pathname
    const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) })
    if (path === '/api/themes') return json({ themes: [], organizationDefault: null, teamDefault: null,
      effectiveDefault: 'nessie', canManageOrganization: true, canManageTeam: true })
    if (path === `/api/todos/${todoId}`) { reads += 1; return json(record) }
    if (path === `/api/threads/${shell.ids.thread}/messages`) return json([{
      id: '00000000-0000-4000-8000-000000000204', role: 'assistant', threadId: shell.ids.thread,
      content: 'Here is the current hotel operations checklist.', createdAt: record.createdAt,
      metadata: { todoRef: { todoId } },
    }])
    return shell.respond(route, request)
  })
  return { ...shell, reads: () => reads, set: next => { record = next }, todoAgentId, todoId }
}
