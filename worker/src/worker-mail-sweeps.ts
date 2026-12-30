import { sweepMailboxFollowUps, sweepStaleCommsReplies } from '@nessie/team-admin'
import { captureWorkerFault, captureWorkerRemoteFault } from './instrument.js'
import { sweepAgentDelegations } from './run/delegation/reconcile.js'
import { sweepDueGmailSends } from './control/gmail-send-sweep.js'
import { authorizeMailboxRead } from './control/mail-arrival-events.js'
import { reclaimExpiredMailboxMessages, dispatchNextMailboxMessage } from './control/mailbox.js'
import type { WorkerSweepDeps } from './worker-runtime-types.js'

export const startWorkerMailSweeps = ({
  abortSignal, encryptionKeyRing, humanAuthorityAdmission, prisma, realtimeTransport,
}: WorkerSweepDeps): (() => void) => {
  let gmailSendSweepInFlight = false
  const gmailSendSweepInterval = setInterval(async () => {
    if (gmailSendSweepInFlight || abortSignal.aborted) return
    gmailSendSweepInFlight = true
    try {
      await sweepDueGmailSends(prisma, { encryptionSecret: encryptionKeyRing })
    } catch (error) {
      captureWorkerRemoteFault(error, 'sweep', 'gmail_send_sweep_failed')
      console.error('[worker.gmail-send-sweep] failed', error)
    } finally {
      gmailSendSweepInFlight = false
    }
  }, 5_000)

  // Reading mailboxes is slow and never holds up a send, so it keeps its own clock.
  let followUpSweepInFlight = false
  const followUpSweepInterval = setInterval(async () => {
    if (followUpSweepInFlight || abortSignal.aborted) return
    followUpSweepInFlight = true
    try {
      await sweepMailboxFollowUps(prisma, {
        encryptionSecret: encryptionKeyRing,
        authorize: async (connection) =>
          await authorizeMailboxRead({ prisma, humanAuthorityAdmission }, connection) === 'allowed',
      })
    } catch (error) {
      captureWorkerFault(error, 'sweep', 'mail_follow_up_sweep_failed')
      console.error('[worker.mail-follow-up-sweep] failed', error)
    } finally {
      followUpSweepInFlight = false
    }
  }, 5_000)

  let mailboxSweepInFlight = false
  let lastCommsReplyRecoveryAt = 0
  const mailboxSweepInterval = setInterval(async () => {
    if (mailboxSweepInFlight || abortSignal.aborted) {
      return
    }

    mailboxSweepInFlight = true
    try {
      await reclaimExpiredMailboxMessages(prisma)
      if (Date.now() - lastCommsReplyRecoveryAt >= 60_000) {
        await sweepStaleCommsReplies(prisma)
        lastCommsReplyRecoveryAt = Date.now()
      }
      await sweepAgentDelegations(prisma, 32, humanAuthorityAdmission, realtimeTransport)

      let dispatched = true
      let iterations = 0
      while (dispatched && iterations < 10) {
        dispatched = await dispatchNextMailboxMessage(prisma, realtimeTransport, humanAuthorityAdmission)
        iterations += 1
      }
    } catch (error) {
      captureWorkerFault(error, 'sweep', 'mailbox_sweep_failed')
      console.error('[worker.mailbox-sweep] failed', error)
    } finally {
      mailboxSweepInFlight = false
    }
  }, 5_000)

  return () => {
    clearInterval(gmailSendSweepInterval)
    clearInterval(followUpSweepInterval)
    clearInterval(mailboxSweepInterval)
  }
}
