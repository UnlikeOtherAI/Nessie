import { z } from 'zod'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { createWhatsAppSignupVerifier, META_DEFAULT_GRAPH_VERSION, type WhatsAppSignupVerifier } from '@nessie/comms-meta'
import { createWhatsAppProvider, type WhatsAppProvider } from './whatsapp-provider.js'

const MetaId = z.string().regex(/^[1-9]\d{4,29}$/)
const Config = z.object({
  appId: MetaId, appSecret: z.string().min(1), configurationId: MetaId, solutionId: MetaId,
  publicOrigin: z.string().url(),
  parentAccountSid: z.string().regex(/^AC[a-fA-F0-9]{32}$/), parentAuthToken: z.string().min(1),
  graphVersion: z.string().regex(/^v\d+\.\d+$/),
})
export type WhatsAppRuntime = {
  prisma: PrismaClient; encryption: EncryptionKeyRingInput; humanAuthority?: HumanAuthorityAdmission
  provider: WhatsAppProvider; publicOrigin: string; appId: string; configurationId: string; solutionId: string
  graphVersion: string
  signupVerifier: WhatsAppSignupVerifier
  admitNew: boolean
}

/** Meta IDs are public configuration. Provider tokens remain backend-only and US1-specific. */
export const resolveWhatsAppRuntime = (input: {
  prisma: PrismaClient; encryption: EncryptionKeyRingInput; humanAuthority?: HumanAuthorityAdmission
  env: Record<string, string | undefined>; warn: (message: string) => void
}): WhatsAppRuntime | null => {
  const values = { appId: input.env.NESSIE_WHATSAPP_META_APP_ID, appSecret: input.env.NESSIE_WHATSAPP_META_APP_SECRET,
    configurationId: input.env.NESSIE_WHATSAPP_CONFIGURATION_ID, solutionId: input.env.NESSIE_WHATSAPP_SOLUTION_ID,
    publicOrigin: input.env.NESSIE_WHATSAPP_PUBLIC_ORIGIN, parentAccountSid: input.env.TWILIO_ACCOUNT_SID,
    graphVersion: input.env.NESSIE_WHATSAPP_GRAPH_VERSION ?? META_DEFAULT_GRAPH_VERSION,
    parentAuthToken: input.env.TWILIO_REGION === 'ie1' ? input.env.TWILIO_US1_AUTH_TOKEN : input.env.TWILIO_AUTH_TOKEN }
  const configured = Config.safeParse(values)
  if (!configured.success) {
    if (Object.entries(values).some(([key, value]) => !key.startsWith('parent') && key !== 'graphVersion' && value)) {
      input.warn('Managed WhatsApp configuration is incomplete or invalid')
    }
    return null
  }
  const url = new URL(configured.data.publicOrigin)
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    input.warn('Managed WhatsApp requires an exact approved HTTPS API origin')
    return null
  }
  return { prisma: input.prisma, encryption: input.encryption, humanAuthority: input.humanAuthority,
    publicOrigin: url.origin, appId: configured.data.appId, configurationId: configured.data.configurationId,
    solutionId: configured.data.solutionId, graphVersion: configured.data.graphVersion,
    signupVerifier: createWhatsAppSignupVerifier(configured.data),
    admitNew: input.env.NESSIE_WHATSAPP_TECH_PROVIDER_APPROVED === 'true',
    provider: createWhatsAppProvider({ parent: {
      accountSid: configured.data.parentAccountSid, authToken: configured.data.parentAuthToken,
    } }),
  }
}
