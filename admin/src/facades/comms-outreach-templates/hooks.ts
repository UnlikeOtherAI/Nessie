import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  MessageTemplateResponseSchema,
  MessageTemplatesResponseSchema,
  MessageTemplateVariantResponseSchema,
  type MessageTemplate,
  type MessageTemplateCreate,
  type MessageTemplateUpdate,
  type MessageTemplateVariantWrite,
  type OutreachChannel,
  type OutreachWhatsAppSubmit,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'

/**
 * Clients › Outreach › Templates (docs/standards/outreach.md → "Templates").
 * The server answers the team the reader is in; nothing here names one. The
 * template page, the composer's Insert template and a WhatsApp channel's
 * summary all read through these hooks.
 */
export const OUTREACH_TEMPLATES_ROOT = '/api/comms/outreach/templates'
const templatePath = (id: string) => `${OUTREACH_TEMPLATES_ROOT}/${encodeURIComponent(id)}`
const variantPath = (id: string, variantId: string) => `${templatePath(id)}/variants/${encodeURIComponent(variantId)}`

export const outreachTemplateKeys = {
  root: () => ['comms-outreach-templates'] as const,
  list: (channel: OutreachChannel | 'all') => ['comms-outreach-templates', 'list', channel] as const,
  one: (id: string) => ['comms-outreach-templates', 'one', id] as const,
}

/** A WhatsApp variant waiting on the provider changes by itself; a minute is soon enough to see it. */
const WAITING_POLL_MS = 60_000

// Each screen names a refusal beside the control that caused it, so the app-wide toast is kept off these.
const quiet = () => undefined

const waitingOnProvider = (template: MessageTemplate | undefined) =>
  template?.variants.some((variant) => variant.approvalState === 'submitted') ?? false

/** The team's templates; with a channel, only those with wording for it. */
export const useOutreachTemplates = (options: { channel?: OutreachChannel; enabled?: boolean } = {}) => {
  const api = useApiClient()
  const query = options.channel ? `?${new URLSearchParams({ channel: options.channel }).toString()}` : ''
  return useQuery<MessageTemplate[]>({
    enabled: options.enabled ?? true,
    placeholderData: keepPreviousData,
    queryFn: async () => MessageTemplatesResponseSchema.parse(await api.get(`${OUTREACH_TEMPLATES_ROOT}${query}`)).templates,
    queryKey: outreachTemplateKeys.list(options.channel ?? 'all'),
  })
}

export const useOutreachTemplate = (id: string) => {
  const api = useApiClient()
  return useQuery<MessageTemplate>({
    enabled: Boolean(id),
    queryFn: async () => MessageTemplateResponseSchema.parse(await api.get(templatePath(id))).template,
    queryKey: outreachTemplateKeys.one(id),
    refetchInterval: (query) => (waitingOnProvider(query.state.data) ? WAITING_POLL_MS : false),
  })
}

/** A write that answers the template puts it on screen at once; the lists catch up after. */
const useSettle = () => {
  const client = useQueryClient()
  return {
    keep: (template: MessageTemplate) => client.setQueryData(outreachTemplateKeys.one(template.id), template),
    refresh: () => client.invalidateQueries({ queryKey: outreachTemplateKeys.root() }),
  }
}

export const useCreateOutreachTemplate = () => {
  const api = useApiClient()
  const settle = useSettle()
  return useMutation({
    mutationFn: async (input: MessageTemplateCreate) =>
      MessageTemplateResponseSchema.parse(await api.post(OUTREACH_TEMPLATES_ROOT, input)).template,
    onError: quiet,
    onSettled: settle.refresh,
    onSuccess: settle.keep,
  })
}

export const useUpdateOutreachTemplate = () => {
  const api = useApiClient()
  const settle = useSettle()
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: MessageTemplateUpdate }) =>
      MessageTemplateResponseSchema.parse(await api.patch(templatePath(id), patch)).template,
    onError: quiet,
    onSettled: settle.refresh,
    onSuccess: settle.keep,
    scope: { id: 'outreach-template-update' },
  })
}

/**
 * One channel × language's wording, written. After a WhatsApp submission the
 * server keeps the submitted revision and makes the new words a draft
 * revision beside it.
 */
export const useWriteOutreachVariant = () => {
  const api = useApiClient()
  const settle = useSettle()
  return useMutation({
    mutationFn: async ({ id, variant }: { id: string; variant: MessageTemplateVariantWrite }) =>
      MessageTemplateResponseSchema.parse(await api.put(`${templatePath(id)}/variants`, variant)).template,
    onError: quiet,
    onSettled: settle.refresh,
    onSuccess: settle.keep,
  })
}

/**
 * A channel's wording in a new language, translated by the team's translation
 * from the template's own language; merge fields are kept as they are.
 */
export const useTranslateOutreachVariant = () => {
  const api = useApiClient()
  const settle = useSettle()
  return useMutation({
    mutationFn: async ({ channel, id, language }: { channel: OutreachChannel; id: string; language: string }) =>
      MessageTemplateResponseSchema.parse(await api.post(`${templatePath(id)}/variants/translate`,
        { channel, language })).template,
    onError: quiet,
    onSettled: settle.refresh,
    onSuccess: settle.keep,
  })
}

/** Submit for approval: the WhatsApp wording goes to Meta and comes back waiting. */
export const useSubmitWhatsAppVariant = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, input, variantId }: { id: string; input: OutreachWhatsAppSubmit; variantId: string }) =>
      MessageTemplateVariantResponseSchema.parse(await api.post(`${variantPath(id, variantId)}/submit`, input)).variant,
    onError: quiet,
    onSettled: () => client.invalidateQueries({ queryKey: outreachTemplateKeys.root() }),
  })
}
