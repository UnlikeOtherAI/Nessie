import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  MailboxSignatureSettingsSchema,
  NamedSignatureSchema,
  SignatureCatalogSchema,
  SignatureChoiceSchema,
  type NamedSignatureBody,
  type SignatureCatalog,
  SignatureFieldSchema,
  SignatureOverviewSchema,
  SignatureTemplateSchema,
  SignatureValuesSchema,
  type CreateSignatureFieldBody,
  type SignatureOverview,
  type MailboxSignatureSettings,
  type UpdateMailboxSignatureSettingsBody,
  type UpdateSignatureFieldBody,
  type UpdateSignatureTemplateBody,
} from '@nessie/schemas'

import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { emailSignatureKeys } from './keys'

/**
 * Company email signature (docs/plans/2026-10-21-email-signatures.md):
 * an organisation default, named templates, admin-defined merge fields, the values a
 * person fills for them, and each mailbox's signature settings.
 */

const BASE = '/api/v1/comms/email-signature'

export const useSignatureOverview = (enabled = true) => {
  const client = useApiClient()
  return useQuery({
    enabled,
    queryKey: emailSignatureKeys.overview,
    queryFn: () => client.get(BASE, SignatureOverviewSchema),
  })
}

const useSignatureCatalogKey = () => {
  const { me } = useAuthSession()
  return emailSignatureKeys.catalog(me?.context.organizationId, me?.context.teamId, me?.user.id)
}

export const useSignatureCatalog = () => {
  const client = useApiClient()
  const queryKey = useSignatureCatalogKey()
  return useQuery({ queryKey, queryFn: () => client.get(`${BASE}/catalog`, SignatureCatalogSchema),
    enabled: Boolean(queryKey[4]), placeholderData: undefined })
}

export const useChooseSignature = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  const key = useSignatureCatalogKey()
  return useMutation({
    mutationFn: (signatureId: string | null) =>
      client.put(`${BASE}/choice`, { signatureId }, undefined, SignatureChoiceSchema),
    onSuccess: ({ signatureId }) => {
      cache.setQueryData<SignatureCatalog>(key, (current) => current ? { ...current, signatureId } : current)
      void cache.invalidateQueries({ queryKey: key })
    },
  })
}

type SignatureWrite = { id: string; template: NamedSignatureBody }
  | { scope: 'organization' | 'team'; template: NamedSignatureBody }

export const useSaveNamedSignature = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (write: SignatureWrite) => 'id' in write
      ? client.put(`${BASE}/templates/${encodeURIComponent(write.id)}`, write.template, undefined, NamedSignatureSchema)
      : client.post(`${BASE}/templates`, write, undefined, NamedSignatureSchema),
    onSuccess: () => cache.invalidateQueries({ queryKey: emailSignatureKeys.catalogs }),
  })
}

export const useDeleteNamedSignature = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => client.delete(`${BASE}/templates/${encodeURIComponent(id)}`),
    onSuccess: () => void cache.invalidateQueries({ queryKey: emailSignatureKeys.catalogs }),
  })
}

export const useUpdateSignatureTemplate = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    // The route answers with the saved template alone, not the overview — the
    // first live save was refused client-side by parsing it as the overview.
    mutationFn: (body: UpdateSignatureTemplateBody) =>
      client.put(`${BASE}/template`, body, undefined, SignatureTemplateSchema),
    onSuccess: (template) => {
      cache.setQueryData<SignatureOverview>(
        emailSignatureKeys.overview,
        (current) => (current ? { ...current, template } : current),
      )
      void cache.invalidateQueries({ queryKey: emailSignatureKeys.overview })
      void cache.invalidateQueries({ queryKey: emailSignatureKeys.mailboxes })
    },
  })
}

export const useCreateSignatureField = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateSignatureFieldBody) =>
      client.post(`${BASE}/fields`, body, undefined, SignatureFieldSchema),
    onSuccess: () => void cache.invalidateQueries({ queryKey: emailSignatureKeys.overview }),
  })
}

export const useUpdateSignatureField = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ fieldId, ...body }: UpdateSignatureFieldBody & { fieldId: string }) =>
      client.patch(`${BASE}/fields/${encodeURIComponent(fieldId)}`, body, undefined, SignatureFieldSchema),
    onSuccess: () => void cache.invalidateQueries({ queryKey: emailSignatureKeys.overview }),
  })
}

export const useDeleteSignatureField = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (fieldId: string) => client.delete(`${BASE}/fields/${encodeURIComponent(fieldId)}`),
    onSuccess: () => void cache.invalidateQueries({ queryKey: emailSignatureKeys.overview }),
  })
}

/** The fill-in form: a person's own values, or anyone's for an org admin. */
export const useSignatureValues = (userId: string | null) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(userId),
    // Somebody's contact details; never another person's under this name.
    placeholderData: undefined,
    queryKey: emailSignatureKeys.values(userId ?? 'none'),
    queryFn: () =>
      client.get(`${BASE}/values/${encodeURIComponent(userId ?? '')}`, SignatureValuesSchema),
  })
}

export const useUpdateSignatureValues = (userId: string | null) => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (values: Record<string, string>) =>
      client.put(`${BASE}/values/${encodeURIComponent(userId ?? '')}`, { values }, undefined, SignatureValuesSchema),
    onSuccess: (saved) => cache.setQueryData(emailSignatureKeys.values(userId ?? 'none'), saved),
  })
}

/** A connected mailbox's or Gmail account's settings, by its `<kind>:<id>` account id. */
export const useMailboxSignatureSettings = (accountId: string | null) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(accountId),
    placeholderData: undefined,
    queryKey: emailSignatureKeys.mailbox(accountId ?? 'none'),
    queryFn: () =>
      client.get(
        `/api/v1/identity/accounts/${encodeURIComponent(accountId ?? '')}/signature`,
        MailboxSignatureSettingsSchema,
      ),
  })
}

export const useSetMailboxSignatureSettings = (accountId: string | null) => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateMailboxSignatureSettingsBody) =>
      client.put(
        `/api/v1/identity/accounts/${encodeURIComponent(accountId ?? '')}/signature`,
        body,
        undefined,
        MailboxSignatureSettingsSchema,
      ),
    onSuccess: (settings: MailboxSignatureSettings) => {
      cache.setQueryData(emailSignatureKeys.mailbox(accountId ?? 'none'), settings)
      void cache.invalidateQueries({ queryKey: emailSignatureKeys.overview })
    },
  })
}
