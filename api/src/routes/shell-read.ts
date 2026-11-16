import type { FastifyReply, FastifyRequest } from 'fastify'

/** The same admitted request and canonical response serializer as the single route. */
export type ShellRead = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>

export const readShellMember = async (read: ShellRead, request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
  const result = await read(request, reply)
  if (reply.sent) return undefined
  if (!result || typeof result !== 'object' || !('data' in result)) throw new Error('Shell reader did not return data')
  return result.data
}
