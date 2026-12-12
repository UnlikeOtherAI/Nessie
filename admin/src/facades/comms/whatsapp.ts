import { z } from 'zod'
import { useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

export const useWhatsAppStatus = (enabled: boolean) =>
  useApiQuery({
    enabled,
    queryFn: (api) => api.get('/api/v1/comms/whatsapp/status', z.object({ configured: z.boolean() })),
    queryKey: customerCommsKeys.whatsAppStatus(),
  })

export const whatsAppSignup = {
  start: z.object({ attempt: z.string(), launchUrl: z.string().url() }),
  number: z.object({ proof: z.string(), address: z.string(), needsRegistration: z.boolean() }),
  result: z.object({
    phoneId: z.string().regex(/^\d+$/), businessId: z.string().regex(/^\d+$/),
    code: z.string().min(1)
  }),
  completed: z.object({ endpointId: z.string().uuid() }),
}
