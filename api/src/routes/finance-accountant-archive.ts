import { fileContentDisposition } from '@nessie/runtime'
import type { FastifyReply } from 'fastify'
import { withAccountantArchive, type AddMember } from '../services/finance-accountant-package/spool.js'

export const sendAccountantArchive = (reply: FastifyReply, signal: AbortSignal, filename: string,
  write: (add: AddMember) => Promise<void>) => withAccountantArchive(async (add, finish) => {
  await write(add)
  const archive = await finish()
  try {
    await reply.type('application/zip').header('Content-Disposition', fileContentDisposition('attachment', filename))
      .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Referrer-Policy', 'no-referrer')
      .header('Content-Length', archive.size).send(archive.stream)
  } finally {
    archive.stream.destroy()
  }
  return reply
}, signal)
