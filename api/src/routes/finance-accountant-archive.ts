import { fileContentDisposition } from '@nessie/runtime'
import type { FastifyReply } from 'fastify'
import { withAccountantArchive, type AddMember } from '../services/finance-accountant-package/spool.js'

export const sendAccountantArchive = (reply: FastifyReply, signal: AbortSignal, filename: string,
  protect: <T>(read: () => Promise<T>) => Promise<T>,
  write: (add: AddMember) => Promise<() => Promise<void>>,
) => withAccountantArchive(async (add, finish) => {
  const { archive, recheck } = await protect(async () => {
    const recheck = await write(add)
    return { archive: await finish(), recheck }
  })
  await recheck()
  signal?.throwIfAborted()
  const stream = archive.openStream()
  try {
    await reply.type('application/zip').header('Content-Disposition', fileContentDisposition('attachment', filename))
      .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Referrer-Policy', 'no-referrer')
      .header('Content-Length', archive.size).send(stream)
  } finally {
    stream.destroy()
  }
  return reply
}, signal)
