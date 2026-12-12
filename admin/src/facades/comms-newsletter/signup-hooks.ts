import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  NewsletterSignupFormSchema,
  NewsletterSignupFormsResponseSchema,
  NewsletterSignupPageSchema,
  NewsletterSignupPropertiesResponseSchema,
  type NewsletterSignupFilter,
  type NewsletterSignupForm,
  type NewsletterSignupFormCreate,
  type NewsletterSignupFormUpdate,
  type NewsletterSignupPage,
  type NewsletterConsentUpdate,
  type NewsletterSignupProperty,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { commsNewsletterKeys } from './keys'

/**
 * Clients › Newsletter › Signup forms (docs/plans/2026-10-16-newsletter-signup-forms.md).
 * The server answers the team the reader is in; nothing here names one.
 * Every screen reads through these hooks and every button is one of these
 * mutations.
 */
const ROOT = '/api/v1/comms/newsletter/forms'
const formPath = (id: string) => `${ROOT}/${encodeURIComponent(id)}`
const signupPath = (formId: string, signupId: string) => `${formPath(formId)}/signups/${encodeURIComponent(signupId)}`

/** Signups arrive while the page is open; a half-minute is soon enough to see them. */
const LIST_POLL_MS = 30_000

// Each screen names a refusal beside the control that caused it, so the
// app-wide "Something went wrong" toast is kept off these.
const quiet = () => undefined

/** Every form of the team, with how its signups stand. */
export const useSignupForms = (enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterSignupForm[]>({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () => NewsletterSignupFormsResponseSchema.parse(await api.get(ROOT)).forms,
    queryKey: commsNewsletterKeys.forms(),
    refetchInterval: LIST_POLL_MS,
  })
}

export const useSignupForm = (id: string | null) => {
  const api = useApiClient()
  return useQuery<NewsletterSignupForm>({
    enabled: Boolean(id),
    queryFn: async () => NewsletterSignupFormSchema.parse(await api.get(formPath(id ?? ''))),
    queryKey: commsNewsletterKeys.form(id ?? ''),
    refetchInterval: LIST_POLL_MS,
  })
}

/** The CRM's properties a field may be written to, as the reader reads the CRM. */
export const useSignupProperties = (enabled = true) => {
  const api = useApiClient()
  return useQuery<NewsletterSignupProperty[]>({
    enabled,
    queryFn: async () => NewsletterSignupPropertiesResponseSchema.parse(await api.get(`${ROOT}/properties`)).properties,
    queryKey: commsNewsletterKeys.signupProperties(),
    staleTime: 60_000,
  })
}

/** A form's signups, a page at a time, by where they stand. */
export const useSignups = (formId: string, filter: NewsletterSignupFilter, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery({
    getNextPageParam: (page: NewsletterSignupPage) => page.meta.nextCursor ?? null,
    initialPageParam: null as string | null,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<NewsletterSignupPage> => {
      const params = new URLSearchParams({ filter })
      if (query.trim()) params.set('q', query.trim())
      if (pageParam) params.set('cursor', pageParam)
      return NewsletterSignupPageSchema.parse(await api.get(`${formPath(formId)}/signups?${params.toString()}`))
    },
    queryKey: commsNewsletterKeys.signups(formId, filter, query),
    refetchInterval: LIST_POLL_MS,
  })
}

const useRefreshForms = () => {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: commsNewsletterKeys.formsRoot() })
}

/**
 * A write that answers the form puts that answer on screen at once. The
 * refresh that follows would get there too, a round trip later, and in between
 * a row that saves as it changes would show the value it had before.
 */
const useKeepForm = () => {
  const client = useQueryClient()
  return (form: NewsletterSignupForm) => client.setQueryData(commsNewsletterKeys.form(form.id), form)
}

export const useCreateSignupForm = () => {
  const api = useApiClient()
  const refresh = useRefreshForms()
  const keep = useKeepForm()
  return useMutation({
    mutationFn: async (input: NewsletterSignupFormCreate) =>
      NewsletterSignupFormSchema.parse(await api.post(ROOT, input)),
    onError: quiet,
    onSettled: refresh,
    onSuccess: keep,
  })
}

export const useUpdateSignupForm = () => {
  const api = useApiClient()
  const refresh = useRefreshForms()
  const keep = useKeepForm()
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: NewsletterSignupFormUpdate }) =>
      NewsletterSignupFormSchema.parse(await api.patch(formPath(id), patch)),
    onError: quiet,
    onSettled: refresh,
    onSuccess: keep,
    // All field patches share one write lane, including callers in different rows.
    scope: { id: 'newsletter-signup-form-update' },
  })
}

export const useDeleteSignupForm = () => {
  const api = useApiClient()
  const refresh = useRefreshForms()
  return useMutation({
    mutationFn: (id: string) => api.delete(formPath(id), { delete: true }),
    onError: quiet,
    onSettled: refresh,
  })
}

/** A pending signup's confirmation email, sent again. */
export const useResendSignupConfirmation = () => {
  const api = useApiClient()
  const refresh = useRefreshForms()
  return useMutation({
    mutationFn: ({ formId, signupId }: { formId: string; signupId: string }) =>
      api.post(`${signupPath(formId, signupId)}/resend`, {}),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useDeleteSignup = () => {
  const api = useApiClient()
  const refresh = useRefreshForms()
  return useMutation({
    mutationFn: ({ formId, signupId }: { formId: string; signupId: string }) =>
      api.delete(signupPath(formId, signupId), { delete: true }),
    onError: quiet,
    onSettled: refresh,
  })
}

/** A colleague setting whether a person may be sent marketing, as themselves; the record's standing is read again. */
export const useUpdateNewsletterConsent = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ recordId, update }: { recordId: string; update: NewsletterConsentUpdate }) =>
      api.put(`/api/v1/comms/newsletter/records/${encodeURIComponent(recordId)}/consent`, update),
    onError: quiet,
    onSettled: (_result, _error, { recordId }) =>
      client.invalidateQueries({ queryKey: commsNewsletterKeys.record(recordId) }),
  })
}
