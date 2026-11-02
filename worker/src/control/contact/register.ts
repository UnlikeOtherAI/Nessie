import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC, CONTACT_FORM_SUBMITTED_TOPIC } from '@nessie/schemas'
import { newsletterOrigins } from '@nessie/team-admin'

import type { WorkerIntegrationSubscriptionDeps } from '../../worker-runtime-types.js'
import type { DeepCrmSubjectCallFor } from '../newsletter/consent-deepcrm.js'
import { handleContactFormSubmitted } from './form-submitted.js'
import { sendContactFormMarketingConfirmation } from './marketing-confirmation.js'

/**
 * A contact form's two jobs (docs/standards/contact-forms.md): each
 * submission's CRM record, list membership and note to the team, and a
 * ticked marketing box's confirmation email. Each sends at most one message
 * through one team mailbox, so the topics take the queue's default of one job
 * at a time in each worker. DeepCRM is reached with the subject-attested call
 * the consent write uses; HubSpot with the team's own connection.
 */
export const registerContactFormSubscriptions = (
  deps: Pick<WorkerIntegrationSubscriptionDeps, 'abortSignal' | 'config' | 'encryptionKeyRing' | 'prisma' | 'subscribe'> & {
    deepCrmSubjectCall: DeepCrmSubjectCallFor
  },
): void => {
  const { abortSignal, config, deepCrmSubjectCall, encryptionKeyRing, prisma, subscribe } = deps
  const secrets = createMcpSecretResolver(prisma, encryptionKeyRing)
  subscribe(
    CONTACT_FORM_SUBMITTED_TOPIC,
    async (job) => {
      await handleContactFormSubmitted({
        deepCrmCall: deepCrmSubjectCall,
        encryptionSecret: encryptionKeyRing,
        prisma,
        resolveSecret: (ref) => secrets.resolve(ref),
      }, job.payload, { attempt: job.attempt })
    },
    { signal: abortSignal },
  )
  subscribe(
    CONTACT_FORM_MARKETING_CONFIRMATION_TOPIC,
    async (job) => {
      // The API verifies the confirmation link with this secret, as a signup's.
      const secret = config.auth.secret
      if (!secret) throw new Error('Contact forms need NESSIE_AUTH_SECRET: the marketing confirmation link is signed with it.')
      await sendContactFormMarketingConfirmation({
        encryptionSecret: encryptionKeyRing,
        origins: () => newsletterOrigins(config),
        prisma,
        secret,
      }, job.payload, { attempt: job.attempt })
    },
    { signal: abortSignal },
  )
}
