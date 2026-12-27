import {
  MailboxSignatureSettingsSchema,
  NamedSignatureSchema,
  SignatureCatalogSchema,
  SignatureChoiceSchema,
  SignatureFieldSchema,
  SignatureOverviewSchema,
  SignatureTemplateSchema,
  SignatureValuesSchema,
  type CreateSignatureFieldBody,
  type MailboxSignatureSettings,
  type NamedSignatureBody,
  type SignatureCatalog,
  type SignatureOverview,
  type UpdateMailboxSignatureSettingsBody,
  type UpdateSignatureFieldBody,
  type UpdateSignatureTemplateBody,
} from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { emailSignatureKeys } from './keys'

const BASE = '/api/v1/comms/email-signature'

export const useSignatureOverview = (enabled = true) =>
  useApiQuery({
    enabled,
    path: BASE,
    queryKey: emailSignatureKeys.overview,
    schema: SignatureOverviewSchema,
  })

const useSignatureCatalogKey = () => {
  const { me } = useAuthSession()
  return emailSignatureKeys.catalog(me?.context.organizationId, me?.context.teamId, me?.user.id)
}

export const useSignatureCatalog = () => {
  const queryKey = useSignatureCatalogKey()
  return useApiQuery({
    enabled: Boolean(queryKey[4]),
    path: `${BASE}/catalog`,
    queryKey,
    schema: SignatureCatalogSchema,
  })
}

export const useChooseSignature = () => {
  const key = useSignatureCatalogKey()
  return useApiMutation({
    invalidate: [key],
    mutationFn: (api, signatureId: string | null) =>
      api.put(`${BASE}/choice`, { signatureId }, undefined, SignatureChoiceSchema),
    onSuccess: ({ signatureId }, _vars, { queryClient }) => {
      queryClient.setQueryData<SignatureCatalog>(key, (current) => (current ? { ...current, signatureId } : current))
    },
  })
}

type SignatureWrite = { id: string; template: NamedSignatureBody }
  | { scope: 'organization' | 'team'; template: NamedSignatureBody }

export const useSaveNamedSignature = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [emailSignatureKeys.catalogs],
    mutationFn: (api, write: SignatureWrite) => ('id' in write
      ? api.put(`${BASE}/templates/${encodeURIComponent(write.id)}`, write.template, undefined, NamedSignatureSchema)
      : api.post(`${BASE}/templates`, write, undefined, NamedSignatureSchema)),
  })

export const useDeleteNamedSignature = () =>
  useApiMutation({
    invalidate: [emailSignatureKeys.catalogs],
    mutationFn: (api, id: string) => api.delete(`${BASE}/templates/${encodeURIComponent(id)}`),
  })

export const useUpdateSignatureTemplate = () =>
  useApiMutation({
    invalidate: [emailSignatureKeys.overview, emailSignatureKeys.mailboxes],
    mutationFn: (api, body: UpdateSignatureTemplateBody) =>
      api.put(`${BASE}/template`, body, undefined, SignatureTemplateSchema),
    onSuccess: (template, _vars, { queryClient }) => {
      queryClient.setQueryData<SignatureOverview>(
        emailSignatureKeys.overview,
        (current) => (current ? { ...current, template } : current),
      )
    },
  })

export const useCreateSignatureField = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [emailSignatureKeys.overview],
    mutationFn: (api, body: CreateSignatureFieldBody) => api.post(`${BASE}/fields`, body, undefined, SignatureFieldSchema),
  })

export const useUpdateSignatureField = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [emailSignatureKeys.overview],
    mutationFn: (api, { fieldId, ...body }: UpdateSignatureFieldBody & { fieldId: string }) =>
      api.patch(`${BASE}/fields/${encodeURIComponent(fieldId)}`, body, undefined, SignatureFieldSchema),
  })

export const useDeleteSignatureField = () =>
  useApiMutation({
    invalidate: [emailSignatureKeys.overview],
    mutationFn: (api, fieldId: string) => api.delete(`${BASE}/fields/${encodeURIComponent(fieldId)}`),
  })

export const useSignatureValues = (userId: string | null) =>
  useApiQuery({
    enabled: Boolean(userId),
    path: `${BASE}/values/${encodeURIComponent(userId ?? '')}`,
    queryKey: emailSignatureKeys.values(userId ?? 'none'),
    schema: SignatureValuesSchema,
  })

export const useUpdateSignatureValues = (userId: string | null) =>
  useApiMutation({
    mutationFn: (api, values: Record<string, string>) =>
      api.put(`${BASE}/values/${encodeURIComponent(userId ?? '')}`, { values }, undefined, SignatureValuesSchema),
    onSuccess: (saved, _vars, { queryClient }) => {
      queryClient.setQueryData(emailSignatureKeys.values(userId ?? 'none'), saved)
    },
  })

export const useMailboxSignatureSettings = (accountId: string | null) =>
  useApiQuery({
    enabled: Boolean(accountId),
    path: `/api/v1/identity/accounts/${encodeURIComponent(accountId ?? '')}/signature`,
    queryKey: emailSignatureKeys.mailbox(accountId ?? 'none'),
    schema: MailboxSignatureSettingsSchema,
  })

export const useSetMailboxSignatureSettings = (accountId: string | null) =>
  useApiMutation<MailboxSignatureSettings, UpdateMailboxSignatureSettingsBody>({
    mutationFn: (api, body) =>
      api.put(`/api/v1/identity/accounts/${encodeURIComponent(accountId ?? '')}/signature`, body, undefined, MailboxSignatureSettingsSchema),
    onSuccess: (settings, _vars, { queryClient }) => {
      queryClient.setQueryData(emailSignatureKeys.mailbox(accountId ?? 'none'), settings)
      void queryClient.invalidateQueries({ queryKey: emailSignatureKeys.overview })
    },
  })
