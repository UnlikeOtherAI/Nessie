import { useTranslation } from 'react-i18next'
import { SocialCommentProviderSchema, SocialCommentModeSchema, type SocialCommentMode } from '@nessie/schemas'

import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { fieldLabelClass } from '../trigger-config'
import { TriggerFieldError, triggerFieldErrorAria } from '../TriggerFieldParts'
import type { InternalEventFormProps } from './index'
import { InternalEventInstructionsField, instructionsOf, withInstructions } from './InternalEventInstructionsField'

/**
 * The comment agent's own settings (docs/plans/2026-09-28-comms/event-triggers.md
 * §8): the Facebook Page or Instagram account whose public comments it
 * answers — a channel the viewer may put an agent on, offered only when its
 * connection allows comments and otherwise named with the reconnect it needs —
 * how far it goes alone, and its standing instructions. It posts
 * `{ endpointId, mode, instructions? }`.
 */

export const PROVIDER_NAMES: Readonly<Record<string, string>> = { facebook: 'Facebook', instagram: 'Instagram' }

const modeOf = (values: Record<string, unknown>): SocialCommentMode => {
  const parsed = SocialCommentModeSchema.safeParse(values['mode'])
  return parsed.success ? parsed.data : 'suggest'
}

export function useCommentChannels(values: InternalEventFormProps['values']) {
  const { t } = useTranslation('triggers')
  const endpoints = useCommsEndpoints()
  const channels = (endpoints.data?.endpoints ?? []).filter((endpoint) => endpoint.canManageAgents
    && SocialCommentProviderSchema.safeParse(endpoint.provider).success)
  const endpointId = typeof values['endpointId'] === 'string' ? values['endpointId'] : ''
  const mode = modeOf(values)
  return { t, endpoints, channels, endpointId, mode }
}

export const SocialPageCommentForm = ({ errors, onChange, values }: InternalEventFormProps) => {
  const { t, endpoints, channels, endpointId, mode } = useCommentChannels(values)
  // The mode is always posted: what the person sees chosen is what the trigger holds.
  const change = (next: Record<string, unknown>) => onChange({ mode, ...values, ...next })
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="social-comment-channel">{t('fields.channel')}</label>
        <select
          className="admin-input"
          {...triggerFieldErrorAria('endpointId', errors['endpointId'])}
          disabled={endpoints.isLoading}
          id="social-comment-channel"
          onChange={(nextEvent) => change({ endpointId: nextEvent.target.value })}
          value={endpointId}
        >
          <option value="">{t('fields.commentChannelPlaceholder')}</option>
          {channels.map((endpoint) => (
            <option disabled={!endpoint.commentsAllowed} key={endpoint.id} value={endpoint.id}>
              {endpoint.commentsAllowed
                ? t('fields.commentChannelOption', {
                  label: endpoint.label, provider: PROVIDER_NAMES[endpoint.provider] ?? endpoint.provider,
                })
                : t('fields.commentChannelNeedsReconnect', {
                  label: endpoint.label, provider: PROVIDER_NAMES[endpoint.provider] ?? endpoint.provider,
                })}
            </option>
          ))}
        </select>
        <span className="text-xs text-[color:var(--tx3)]">
          {!endpoints.isLoading && channels.length === 0 ? t('fields.commentChannelNone') : t('fields.commentChannelHelp')}
        </span>
        <TriggerFieldError field="endpointId" message={errors['endpointId']} />
      </div>
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="social-comment-mode">{t('fields.mode')}</label>
        <select
          className="admin-input"
          {...triggerFieldErrorAria('mode', errors['mode'])}
          id="social-comment-mode"
          onChange={(nextEvent) => change({ mode: SocialCommentModeSchema.parse(nextEvent.target.value) })}
          value={mode}
        >
          <option value="suggest">{t('fields.modeSuggest')}</option>
          <option value="automatic">{t('fields.modeAutomatic')}</option>
        </select>
        <span className="text-xs text-[color:var(--tx3)]">
          {t(mode === 'suggest' ? 'fields.commentModeSuggestHelp' : 'fields.commentModeAutomaticHelp')}
        </span>
        <TriggerFieldError field="mode" message={errors['mode']} />
      </div>
      <InternalEventInstructionsField
        error={errors['instructions']}
        id="social-comment-instructions"
        onChange={(general) => onChange(withInstructions({ mode, ...values }, general))}
        value={instructionsOf(values)}
      />
    </div>
  )
}
