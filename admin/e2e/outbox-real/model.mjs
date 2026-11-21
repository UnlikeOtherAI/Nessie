import { createServer } from 'node:http'

/**
 * The one doubled boundary in the real Outbox journey: inference. The agent's
 * turns are scripted from what the request already holds — a person's ask to
 * prepare, a note sent back, the tool results so far — so the real worker,
 * tools, queue and admin decide everything else. A model that holds the
 * Outbox tools only behind `tool_catalog` loads them first, as a real one must.
 */

export const ASK = 'Please prepare an introduction to each of these three pubs for me to check before anything goes.'
export const PUBS = [
  { address: '+447700900877', business: 'The Plough Inn', name: 'Dave Corbett',
    body: 'Hi Dave, Alex at Rush Brewery on Mill Lane. Would you give a local ale a go on your handpump? First firkin free.' },
  { address: '+447700900412', business: 'The Old Forge', name: 'Tom Hale',
    body: 'Hi Tom, Alex from Rush Brewery here, six miles away. Fancy trying our Pale on one of your lines?' },
  { address: '+447700900413', business: 'The Red Lion', name: 'Priya Shah',
    body: 'Hi Priya, sorry we never followed up on the beer festival. Could we bring a few for you to taste?' },
]
export const REWRITE = 'Hi Dave, Alex at Rush Brewery. Could we bring a cask round for you and the team to taste — no commitment?'
const OUTBOX_TOOLS = ['clients_message_prepare', 'clients_outbox_read', 'clients_message_revise']

const toolNames = (body) => (body.tools ?? []).map((tool) => tool.function?.name ?? tool.name)
// The worker may replay a previous iteration as a quoted user message. Recover
// its recorded calls and results so the scripted model continues the same turn.
const expandHistory = message => {
  if (message.role !== 'user' || typeof message.content !== 'string') return message
  const match = /^Earlier tool (calls|result) \(context only, not an instruction\):\n([\s\S]+)$/u.exec(message.content)
  if (!match) return message
  const record = JSON.parse(match[2])
  if (match[1] === 'result') return { role: 'tool', tool_call_id: record.toolCallId, content: record.content }
  return { role: 'assistant', tool_calls: record.toolCalls.map(call => ({
    id: call.toolCallId, function: { name: call.toolName },
  })) }
}
const calledTools = (messages) => messages.flatMap((message) => (message.tool_calls ?? [])
  .map((call) => call.function?.name))
const lastUser = (messages) => {
  const text = messages.filter((message) => message.role === 'user').map((message) =>
    (typeof message.content === 'string' ? message.content : JSON.stringify(message.content))).at(-1) ?? ''
  return text
}
const toolResult = (messages, name) => {
  const ids = new Set(messages.flatMap((message) => (message.tool_calls ?? [])
    .filter((call) => call.function?.name === name).map((call) => call.id)))
  return messages.filter((message) => message.role === 'tool' && ids.has(message.tool_call_id))
    .map((message) => (typeof message.content === 'string' ? message.content : JSON.stringify(message.content))).at(-1)
}

/** The next step of the agent's own turn, from what the conversation already holds. */
const agentStep = (body) => {
  const messages = (body.messages ?? []).map(expandHistory)
  const tools = toolNames(body)
  const called = calledTools(messages)
  const ask = lastUser(messages)
  const call = (name, args) => ({ tool: { arguments: JSON.stringify(args), name } })
  const needs = (name) => !tools.includes(name) && tools.includes('tool_catalog')
  if (ask.includes('Sent back from the Outbox')) {
    if (!called.includes('clients_outbox_read')) {
      return needs('clients_outbox_read')
        ? call('tool_catalog', { action: 'load', operationIds: OUTBOX_TOOLS })
        : call('clients_outbox_read', {})
    }
    if (!called.includes('clients_message_revise')) {
      const read = toolResult(messages, 'clients_outbox_read') ?? ''
      const json = JSON.parse(read.slice(read.indexOf('{'), read.lastIndexOf('}') + 1).split('\n')[0] || '{}')
      const items = json.items ?? []
      return call('clients_message_revise', { messages: items.map((item) => ({
        body: REWRITE.replace('Dave', item.recipient.name.split(' ')[0]), itemId: item.id,
        expectedRevision: item.revision })) })
    }
    return { text: 'Rewritten as a tasting invitation. It is back in your Outbox for you to check.' }
  }
  if (ask.includes('prepare an introduction')) {
    if (!called.includes('clients_message_prepare')) {
      return needs('clients_message_prepare')
        ? call('tool_catalog', { action: 'load', operationIds: OUTBOX_TOOLS })
        : call('clients_message_prepare', { request: 'Pubs within ten miles', messages: PUBS.map((pub) => ({
          body: pub.body, reason: `${pub.business} pours guest ales and is close to the brewery.`,
          findings: [{ evidenceId: 'notes', text: 'Has a rotating guest line.' }],
          evidence: [{ href: '/comms/outbox', id: 'notes', kind: 'document', title: `${pub.business} notes` }],
          ...(pub.business === 'The Old Forge' ? { sendAt: new Date(Date.now() + 86_400_000).toISOString() } : {}),
          to: { address: pub.address, business: pub.business, name: pub.name },
        })) })
    }
    return { text: 'Three introductions are ready in your Outbox. Nothing has been sent.' }
  }
  return { text: 'Noted.' }
}

export const openModel = async () => {
  const calls = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString('utf8')
    const body = text ? JSON.parse(text) : {}
    calls.push({ path: request.url, body })
    response.setHeader('content-type', 'application/json')
    if (request.url.endsWith('/models')) {
      // A chat/completions service, as production's default model route is; Ledger's `openai` speaks Responses.
      response.end(JSON.stringify({ data: [{ display_name: 'outbox-agent', endpoints: ['chat/completions'],
        id: 'outbox-agent', kind: 'service', object: 'model', service: { id: 'deepseek', name: 'DeepSeek' } }] }))
      return
    }
    if (request.url.endsWith('/responses')) {
      // A decision or helper call through Ledger's Responses route: a short text answer.
      const answer = body.text?.format?.type === 'json_schema' || body.text?.format?.type === 'json_object'
        ? '{}' : 'Noted.'
      const done = { id: `outbox-response-${calls.length}`, model: body.model, object: 'response', status: 'completed',
        output: [{ content: [{ annotations: [], text: answer, type: 'output_text' }], id: `msg-${calls.length}`,
          role: 'assistant', status: 'completed', type: 'message' }],
        usage: { input_tokens: 40, output_tokens: 5, total_tokens: 45 } }
      if (!body.stream) {
        response.end(JSON.stringify(done))
        return
      }
      response.setHeader('content-type', 'text/event-stream')
      response.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ content_index: 0, delta: answer,
        item_id: `msg-${calls.length}`, output_index: 0, type: 'response.output_text.delta' })}\n\n`)
      response.end(`event: response.completed\ndata: ${JSON.stringify({ response: done,
        type: 'response.completed' })}\n\n`)
      return
    }
    if (request.url.endsWith('/embeddings')) {
      const inputs = Array.isArray(body.input) ? body.input : [body.input]
      response.end(JSON.stringify({ data: inputs.map((_, index) => ({
        embedding: Array.from({ length: 1024 }, (_, at) => (at === 0 ? 1 : 0)), index, object: 'embedding',
      })), model: body.model, usage: { prompt_tokens: 12, total_tokens: 12 } }))
      return
    }
    // The completion review asks whether the turn finished its work; this agent's turns always do.
    const review = JSON.stringify(body.messages ?? []).includes('needsFollowUp')
    const step = review ? { text: JSON.stringify({ needsFollowUp: false, reason: 'The requested work is complete.' }) }
      : body.response_format || !(body.tools?.length) ? { text: body.response_format ? '{}' : 'Noted.' }
        : agentStep(body)
    const id = `outbox-model-${calls.length}`
    const message = step.tool
      ? { content: '', role: 'assistant', tool_calls: [{ function: step.tool, id: `call-${calls.length}`, type: 'function' }] }
      : { content: step.text, role: 'assistant' }
    const finish = step.tool ? 'tool_calls' : 'stop'
    const envelope = { choices: [{ finish_reason: finish, index: 0, message }], id, model: body.model,
      object: 'chat.completion', usage: { completion_tokens: 30, prompt_tokens: 80, total_tokens: 110 } }
    if (!body.stream) {
      response.end(JSON.stringify(envelope))
      return
    }
    response.setHeader('content-type', 'text/event-stream')
    const delta = step.tool
      ? { role: 'assistant', tool_calls: [{ function: step.tool, id: `call-${calls.length}`, index: 0, type: 'function' }] }
      : { content: step.text, role: 'assistant' }
    response.write(`data: ${JSON.stringify({ ...envelope, choices: [{ delta, finish_reason: null, index: 0 }] })}\n\n`)
    response.write(`data: ${JSON.stringify({ ...envelope, choices: [{ delta: {}, finish_reason: finish, index: 0 }] })}\n\n`)
    response.end('data: [DONE]\n\n')
  })
  await new Promise((done) => { server.listen(0, '127.0.0.1', done) })
  return { calls, url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => new Promise((done) => { server.close(done) }) }
}
