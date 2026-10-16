import type { TFunction } from 'i18next'
import type { CommsEndpointProvider } from '@nessie/schemas'

/*
 * The words for a Clients provider. A provider value is a wire identifier;
 * what a person reads is always one of these translated names.
 */

export const providerName = (t: TFunction<'comms'>, provider: CommsEndpointProvider): string =>
  t(`providers.${provider}`)

/** True for the channel that is a chat bubble on the team's own website. */
export const isWebsiteChatProvider = (provider: CommsEndpointProvider): provider is 'web' => provider === 'web'

/** True for the providers whose channel is a Facebook Page or its Instagram account. */
export const isMetaProvider = (provider: CommsEndpointProvider): provider is 'facebook' | 'instagram' =>
  provider === 'facebook' || provider === 'instagram'

/**
 * The name a queue row, a reader header and the composer print for the
 * customer. The server has already chosen the display name or the address;
 * only an empty label needs a word of our own, and that word says where the
 * person wrote from rather than pretending to know them.
 */
export const customerName = (
  t: TFunction<'comms'>,
  provider: CommsEndpointProvider,
  label: string | null | undefined,
): string => {
  const name = label?.trim()
  if (name) return name
  if (provider === 'web') return t('providers.customer.web')
  return isMetaProvider(provider) ? t(`providers.customer.${provider}`) : t('queue.unknownCustomer')
}
