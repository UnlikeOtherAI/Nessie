import { useMemo } from 'react'
import type { ChatAssistantSurface } from '@nessie/schemas'
import type {
  ChannelRecord,
  DeepWaterAgentAccessResponse,
  IntegratedProductResponse,
  IntegrationPluginManifest,
} from '../../lib/api-client'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useIsOrganizationAdmin } from '../auth/hooks'
import { isExternalAgentChannel } from '../personal-assistant/hooks'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { threadKeys } from '../threads/keys'
import {
  deepWaterAgentAccessKey,
  deepWaterAgentAccessKeyPrefix,
  integratedProductsKey,
  integratedProductsKeyPrefix,
  integrationManifestKey,
  type IntegrationQueryScope,
} from './keys'

const useIntegrationQueryScope = (): IntegrationQueryScope | null => {
  const { me } = useAuthSession()
  const isOrganizationAdmin = useIsOrganizationAdmin()
  return me
    ? {
        isOrganizationAdmin,
        organizationId: me.context.organizationId,
        teamId: me.context.teamId,
        userId: me.user.id,
      }
    : null
}

export const useIntegratedProducts = () => {
  const scope = useIntegrationQueryScope()
  // Products belong to the whole team; a guest of one project has none.
  const guest = useAuthSession().me?.context.standing === 'guest'
  return useApiQuery<IntegratedProductResponse[]>({
    enabled: scope !== null && !guest,
    path: '/api/v1/integrations/products',
    queryKey: scope ? integratedProductsKey(scope) : [...integratedProductsKeyPrefix, 'signed-out'],
  })
}

export const useIntegrationPluginManifest = (productSlug?: string) =>
  useApiQuery<IntegrationPluginManifest>({
    enabled: Boolean(productSlug),
    keepPrevious: true,
    path: `/api/v1/integrations/products/${productSlug}/manifest`,
    queryKey: integrationManifestKey(productSlug),
  })

export type ExternalAgentIdentity = {
  productSlug: string
  name: string
  description: string | null
  iconGlyph: string | null
  conversationStarters: string[]
}

export const useExternalAgentIdentity = (
  channel: ChannelRecord | null | undefined,
): ExternalAgentIdentity | null => {
  const isExternal = isExternalAgentChannel(channel)
  const productsQuery = useIntegratedProducts()
  const product = isExternal
    ? productsQuery.data?.find((entry) => entry.name === channel?.label)
    : undefined
  const manifestQuery = useIntegrationPluginManifest(product?.slug)

  return useMemo(() => {
    if (!isExternal || !product || !manifestQuery.data) return null
    const manifest = manifestQuery.data
    const chat = manifest.surfaces.find(
      (surface): surface is ChatAssistantSurface => surface.type === 'chat_assistant',
    )
    return {
      productSlug: product.slug,
      name: chat?.label ?? product.name,
      description: chat?.description ?? (product.summary || null),
      iconGlyph: chat?.iconGlyph ?? null,
      conversationStarters: manifest.conversationStarters ?? [],
    }
  }, [isExternal, product, manifestQuery.data])
}

export const useDeepWaterAgentAccess = (enabled = true) => {
  const scope = useIntegrationQueryScope()
  return useApiQuery<DeepWaterAgentAccessResponse>({
    enabled: enabled && scope !== null,
    path: '/api/v1/integrations/products/deep-water/agent-access',
    queryKey: scope ? deepWaterAgentAccessKey(scope) : [...deepWaterAgentAccessKeyPrefix, 'signed-out'],
  })
}

export type ExternalAgentSyncResponse = { imported: number; total: number }

export const useSyncExternalAgentChannel = () =>
  useApiMutation<ExternalAgentSyncResponse, { channelId: string; threadId?: string }>({
    invalidate: (result, input) =>
      result.imported > 0 && input.threadId ? [threadKeys.messages(input.threadId)] : [],
    mutationFn: (apiClient, input) =>
      apiClient.post<ExternalAgentSyncResponse>(`/api/v1/integrations/channels/${input.channelId}/external-sync`),
  })
