import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'

export const useWhatsAppStatus = (enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ enabled, queryKey: [...customerCommsKeys.all, 'whatsapp-status'],
    queryFn: () => api.get('/api/comms/whatsapp/status', z.object({ configured: z.boolean() })) })
}

export const whatsAppSignup = {
  start: z.object({ attempt: z.string(), launchUrl: z.string().url() }),
  number: z.object({ proof: z.string(), address: z.string(), needsRegistration: z.boolean() }),
  result: z.object({ phoneId: z.string().regex(/^\d+$/), businessId: z.string().regex(/^\d+$/),
    code: z.string().min(1) }),
  completed: z.object({ endpointId: z.string().uuid() }),
}
