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
import { withQueryParams } from '../../lib/url'
import { customerCommsKeys } from '../comms/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export const OUTREACH_TEMPLATES_ROOT = '/api/v1/comms/outreach/templates'
const templatePath = (id: string) => `${OUTREACH_TEMPLATES_ROOT}/${encodeURIComponent(id)}`
const variantPath = (id: string, variantId: string) => `${templatePath(id)}/variants/${encodeURIComponent(variantId)}`
const WAITING_POLL_MS = 60_000
const quiet = () => undefined

const waitingOnProvider = (template: MessageTemplate | undefined) =>
  template?.variants.some((variant) => variant.approvalState === 'submitted') ?? false

export const useOutreachTemplates = (options: { channel?: OutreachChannel; enabled?: boolean } = {}) =>
  useApiQuery<MessageTemplate[]>({
    enabled: options.enabled ?? true,
    // The available wordings belong to this channel. An SMS template cannot stand in for an email.
    queryFn: async (api) => MessageTemplatesResponseSchema.parse(
      await api.get(withQueryParams(OUTREACH_TEMPLATES_ROOT, { channel: options.channel })),
    ).templates,
    queryKey: customerCommsKeys.outreachTemplates(options.channel ?? 'all'),
  })

export const useOutreachTemplate = (id: string) =>
  useApiQuery<MessageTemplate>({
    enabled: Boolean(id),
    queryFn: async (api) => MessageTemplateResponseSchema.parse(await api.get(templatePath(id))).template,
    queryKey: customerCommsKeys.outreachTemplate(id),
    refetchInterval: (query) => (waitingOnProvider(query.state.data) ? WAITING_POLL_MS : false),
  })

const useOutreachTemplateMutation = <TVariables>(
  mutationFn: Parameters<typeof useApiMutation<MessageTemplate, TVariables>>[0]['mutationFn'],
  scope?: { id: string },
) =>
  useApiMutation<MessageTemplate, TVariables>({
    mutationFn,
    onError: quiet,
    onSettled: (_data, _error, _vars, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: customerCommsKeys.outreach }),
    onSuccess: (template, _vars, { queryClient }) => {
      queryClient.setQueryData(customerCommsKeys.outreachTemplate(template.id), template)
    },
    scope,
  })

export const useCreateOutreachTemplate = () =>
  useOutreachTemplateMutation<MessageTemplateCreate>(async (api, input) =>
    MessageTemplateResponseSchema.parse(await api.post(OUTREACH_TEMPLATES_ROOT, input)).template)

export const useUpdateOutreachTemplate = () =>
  useOutreachTemplateMutation<{ id: string; patch: MessageTemplateUpdate }>(
    async (api, { id, patch }) =>
      MessageTemplateResponseSchema.parse(await api.patch(templatePath(id), patch)).template,
    { id: 'outreach-template-update' },
  )

export const useWriteOutreachVariant = () =>
  useOutreachTemplateMutation<{ id: string; variant: MessageTemplateVariantWrite }>(async (api, { id, variant }) =>
    MessageTemplateResponseSchema.parse(await api.put(`${templatePath(id)}/variants`, variant)).template)

export const useTranslateOutreachVariant = () =>
  useOutreachTemplateMutation<{ channel: OutreachChannel; id: string; language: string }>(
    async (api, { channel, id, language }) =>
      MessageTemplateResponseSchema.parse(await api.post(`${templatePath(id)}/variants/translate`, { channel, language })).template,
  )

export const useSubmitWhatsAppVariant = () =>
  useApiMutation({
    mutationFn: async (
      api, { id, input, variantId }: { id: string; input: OutreachWhatsAppSubmit; variantId: string }
    ) =>
      MessageTemplateVariantResponseSchema.parse(await api.post(`${variantPath(id, variantId)}/submit`, input)).variant,
    onError: quiet,
    onSettled: (_data, _error, _vars, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: customerCommsKeys.outreach }),
  })
