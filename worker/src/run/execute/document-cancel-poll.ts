import { captureWorkerFault } from '../../instrument.js'
import type { PrismaClient } from '@prisma/client'
import type { DocumentStreamRecorder } from './document-stream.js'

const POLL_INTERVAL_MS = 1_000

type PollInput = {
  always?: boolean
  documentStream: DocumentStreamRecorder | undefined
  onCancelled: () => void
  prisma: PrismaClient
  runId: string
}

/**
 * Watches for a cancellation while a document is being written.
 *
 * The agentic loop only checks `cancelRequestedAt` between iterations and after
 * tool batches, which for a multi-minute document means Stop appears to do
 * nothing until the whole thing has been written. This polls on its own timer —
 * never inside the provider read loop, where an awaited query would throttle
 * the very stream it is watching — and only touches the database while a
 * session is actually open, so ordinary runs pay nothing.
 */
export const startCancellationPoll = (input: PollInput): { stop: () => void } => {
  let stopped = false
  let checking = false
  let failures = 0

  const timer = setInterval(() => {
    if (stopped || checking) return
    if (!input.always && !input.documentStream?.hasOpenSession()) return
    checking = true
    void input.prisma.run
      .findUnique({ select: { cancelRequestedAt: true }, where: { id: input.runId } })
      .then((row) => {
        failures = 0
        if (!stopped && row?.cancelRequestedAt) {
          input.onCancelled()
        }
      })
      .catch((error: unknown) => {
        failures += 1
        if (!stopped && failures >= 2) captureWorkerFault(error, 'run', 'cancel_poll_failed')
      })
      .finally(() => {
        checking = false
      })
  }, POLL_INTERVAL_MS)
  timer.unref?.()

  return {
    stop: () => {
      stopped = true
      clearInterval(timer)
    },
  }
}
