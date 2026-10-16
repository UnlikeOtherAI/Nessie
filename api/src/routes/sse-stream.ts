import type { FastifyReply } from 'fastify'
import type { ChatEventStream } from '../services/chat-tool-loop.js'

/** HTTP/SSE framing and response lifecycle belong at the route boundary. */
export const createSseEventStream = (
  reply: FastifyReply,
  corsHeaders: Record<string, string>,
): ChatEventStream => ({
  open: () => {
    // This adapter owns the raw response from this point. Without hijacking,
    // Fastify tries to send the handler's returned reply after `close()` has
    // already ended the raw stream, which raises ERR_HTTP_HEADERS_SENT.
    reply.hijack()
    reply.raw.writeHead(200, {
      ...corsHeaders,
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream',
      'X-Accel-Buffering': 'no',
    })
    reply.raw.socket?.setNoDelay(true)
  },
  write: (event, data) => { reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) },
  close: () => { reply.raw.end() },
})
