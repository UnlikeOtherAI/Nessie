import type { FastifyReply } from 'fastify'
import type { ChatEventStream } from '../services/chat-tool-loop.js'

/** HTTP/SSE framing and response lifecycle belong at the route boundary. */
export const createSseEventStream = (
  reply: FastifyReply,
  corsHeaders: Record<string, string>,
): ChatEventStream => ({
  open: () => {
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
