import { createServer } from 'node:http'

export const RUN_ANSWER = 'Compare the acceptance checklist with the completed work, then explain any remaining gap.'

// Only inference is doubled. Catalogue, queue, worker, storage and browser HTTP
// requests use the real stack. Every supplied item id is echoed by the model.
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
      response.end(JSON.stringify({ data: ['store-source', 'store-installed'].map((id) => ({
        display_name: id, endpoints: ['chat/completions'], id, kind: 'service', object: 'model',
        service: { id: 'openai', name: 'OpenAI' },
      })) }))
      return
    }
    if (request.url.endsWith('/embeddings')) {
      const inputs = Array.isArray(body.input) ? body.input : [body.input]
      response.end(JSON.stringify({ data: inputs.map((_, index) => ({
        embedding: Array.from({ length: 1024 }, (_, at) => at === 0 ? 1 : 0), index, object: 'embedding',
      })), model: body.model, usage: { prompt_tokens: 12, total_tokens: 12 } }))
      return
    }
    // Ledger's `openai` service speaks Responses (`input`); chat/completions carries `messages`.
    const turns = body.messages ?? (Array.isArray(body.input) ? body.input : [])
    const content = turns.filter((message) => message.role === 'user').at(-1)?.content
    const user = Array.isArray(content) ? content.map((part) => part.text ?? '').join('') : content
    let input
    try { input = JSON.parse(user) } catch { /* ordinary run */ }
    const answer = input?.items
      ? JSON.stringify({ items: input.items.map((item) => input.agent
        ? { findings: [], id: item.id }
        : { id: item.id, removed: { links: 0, numbers: 0, organisations: 0, other: 0, people: 0 }, text: item.text }) })
      : input?.proposedFinalAnswer && input?.delivery && input?.reviewTask
        ? JSON.stringify({ needsFollowUp: false, reason: 'The answer explains the handover procedure.' })
        : body.response_format || body.text?.format ? '{}' : RUN_ANSWER
    if (request.url.endsWith('/responses')) {
      const done = { id: `store-response-${calls.length}`, model: body.model, object: 'response', status: 'completed',
        output: [{ content: [{ annotations: [], text: answer, type: 'output_text' }], id: `msg-${calls.length}`,
          role: 'assistant', status: 'completed', type: 'message' }],
        usage: { input_tokens: 80, output_tokens: 30, total_tokens: 110 } }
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
    const envelope = { choices: [{ finish_reason: 'stop', index: 0,
      message: { content: answer, role: 'assistant' } }], id: `store-model-${calls.length}`,
    model: body.model, object: 'chat.completion', usage: { completion_tokens: 30, prompt_tokens: 80, total_tokens: 110 } }
    if (body.stream) {
      response.setHeader('content-type', 'text/event-stream')
      response.write(`data: ${JSON.stringify({ ...envelope, choices: [{ delta: { content: answer, role: 'assistant' },
        finish_reason: null, index: 0 }] })}\n\n`)
      response.write(`data: ${JSON.stringify({ ...envelope, choices: [{ delta: {}, finish_reason: 'stop', index: 0 }] })}\n\n`)
      response.end('data: [DONE]\n\n')
    } else response.end(JSON.stringify(envelope))
  })
  await new Promise((done) => { server.listen(0, '127.0.0.1', done) })
  return { calls, url: `http://127.0.0.1:${server.address().port}/v1`,
    close: () => new Promise((done) => { server.close(done) }) }
}
