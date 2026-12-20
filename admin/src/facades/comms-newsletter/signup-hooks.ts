import { keepPreviousData, useInfiniteQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  NewsletterSignupFormSchema,
  NewsletterSignupFormsResponseSchema,
  NewsletterSignupPageSchema,
  NewsletterSignupPropertiesResponseSchema,
  type NewsletterConsentUpdate,
  type NewsletterSignupFilter,
  type NewsletterSignupForm,
  type NewsletterSignupFormCreate,
  type NewsletterSignupFormUpdate,
  type NewsletterSignupPage,
  type NewsletterSignupProperty,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsNewsletterKeys } from './keys'

const ROOT = '/api/v1/comms/newsletter/forms'
const formPath = (id: string) => `${ROOT}/${encodeURIComponent(id)}`
const signupPath = (formId: string, signupId: string) => `${formPath(formId)}/signups/${encodeURIComponent(signupId)}`
const LIST_POLL_MS = 30_000
const quiet = () => undefined
const settleForms = (_d: unknown, _e: Error | null, _v: unknown, { queryClient }: { queryClient: QueryClient }) =>
  queryClient.invalidateQueries({ queryKey: commsNewsletterKeys.formsRoot() })

export const useSignupForms = (enabled = true) =>
  useApiQuery<NewsletterSignupForm[]>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) => NewsletterSignupFormsResponseSchema.parse(await api.get(ROOT)).forms,
    queryKey: commsNewsletterKeys.forms(),
    refetchInterval: LIST_POLL_MS,
  })

export const useSignupForm = (id: string | null) =>
  useApiQuery<NewsletterSignupForm>({
    enabled: Boolean(id),
    queryFn: async (api) => NewsletterSignupFormSchema.parse(await api.get(formPath(id ?? ''))),
    queryKey: commsNewsletterKeys.form(id ?? ''),
    refetchInterval: LIST_POLL_MS,
  })

export const useSignupProperties = (enabled = true) =>
  useApiQuery<NewsletterSignupProperty[]>({
    enabled,
    queryFn: async (api) => NewsletterSignupPropertiesResponseSchema.parse(await api.get(`${ROOT}/properties`)).properties,
    queryKey: commsNewsletterKeys.signupProperties(),
    staleTime: 60_000,
  })

export const useSignups = (formId: string, filter: NewsletterSignupFilter, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery({
    getNextPageParam: (page: NewsletterSignupPage) => page.meta.nextCursor ?? null,
    initialPageParam: null as string | null,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<NewsletterSignupPage> =>
      NewsletterSignupPageSchema.parse(
        await api.get(
          withQueryParams(`${formPath(formId)}/signups`, { filter, q: query.trim(), cursor: pageParam }),
        ),
      ),
    queryKey: commsNewsletterKeys.signups(formId, filter, query),
    refetchInterval: LIST_POLL_MS,
  })
}

export const useCreateSignupForm = () =>
  useApiMutation({
    mutationFn: async (api, input: NewsletterSignupFormCreate) =>
      NewsletterSignupFormSchema.parse(await api.post(ROOT, input)),
    onError: quiet,
    onSettled: settleForms,
    onSuccess: (form, _v, { queryClient }) => queryClient.setQueryData(commsNewsletterKeys.form(form.id), form),
  })

const UPDATE_SIGNUP_FORM_KEY = ['comms-newsletter', 'forms', 'update'] as const

export const useUpdateSignupForm = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation<
    NewsletterSignupForm,
    Error,
    { id: string; patch: NewsletterSignupFormUpdate; hasQueuedFollowUp?: () => boolean }
  >({
    mutationKey: UPDATE_SIGNUP_FORM_KEY,
    mutationFn: async ({ id, patch }) => {
      await client.cancelQueries({ queryKey: commsNewsletterKeys.form(id) })
      return NewsletterSignupFormSchema.parse(await api.patch(formPath(id), patch))
    },
    onError: quiet,
    onSettled: (_data, error, vars) => {
      if (vars.hasQueuedFollowUp?.()) return
      if (client.isMutating({ mutationKey: UPDATE_SIGNUP_FORM_KEY }) > 1) return
      void client.invalidateQueries({ queryKey: commsNewsletterKeys.forms() })
      if (error) void client.invalidateQueries({ queryKey: commsNewsletterKeys.form(vars.id) })
    },
    onSuccess: (form, vars) => {
      if (vars.hasQueuedFollowUp?.()) return
      client.setQueryData(commsNewsletterKeys.form(form.id), form)
    },
    scope: { id: 'newsletter-signup-form-update' },
  })
}

export const useDeleteSignupForm = () =>
  useApiMutation({
    mutationFn: (api, id: string) => api.delete(formPath(id), { delete: true }),
    onError: quiet,
    onSettled: settleForms,
  })

export const useResendSignupConfirmation = () =>
  useApiMutation({
    mutationFn: (api, { formId, signupId }: { formId: string; signupId: string }) =>
      api.post(`${signupPath(formId, signupId)}/resend`, {}),
    onError: quiet,
    onSettled: settleForms,
  })

export const useDeleteSignup = () =>
  useApiMutation({
    mutationFn: (api, { formId, signupId }: { formId: string; signupId: string }) =>
      api.delete(signupPath(formId, signupId), { delete: true }),
    onError: quiet,
    onSettled: settleForms,
  })

export const useUpdateNewsletterConsent = () =>
  useApiMutation({
    mutationFn: (api, { recordId, update }: { recordId: string; update: NewsletterConsentUpdate }) =>
      api.put(`/api/v1/comms/newsletter/records/${encodeURIComponent(recordId)}/consent`, update),
    onError: quiet,
    onSettled: (_result, _error, { recordId }, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: commsNewsletterKeys.record(recordId) }),
  })
