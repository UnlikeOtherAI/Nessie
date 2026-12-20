import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import {
  CONTACT_FORM_ROUTES,
  ContactFormSchema,
  ContactFormSubmissionPageSchema,
  ContactFormsResponseSchema,
  type ContactForm,
  type ContactFormCreate,
  type ContactFormSubmissionFilter,
  type ContactFormSubmissionPage,
  type ContactFormUpdate,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { contactFormKeys } from './keys'

const LIST_POLL_MS = 30_000
const submissionPath = (formId: string, submissionId: string) =>
  CONTACT_FORM_ROUTES.submission(encodeURIComponent(formId), encodeURIComponent(submissionId))
const quiet = () => undefined

export const useContactForms = (enabled = true) =>
  useApiQuery<ContactForm[]>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) => ContactFormsResponseSchema.parse(await api.get(CONTACT_FORM_ROUTES.forms)).forms,
    queryKey: contactFormKeys.forms(),
    refetchInterval: LIST_POLL_MS,
  })

export const useContactForm = (id: string | null) =>
  useApiQuery<ContactForm>({
    enabled: Boolean(id),
    path: CONTACT_FORM_ROUTES.form(encodeURIComponent(id ?? '')),
    queryKey: contactFormKeys.form(id ?? ''),
    refetchInterval: LIST_POLL_MS,
    schema: ContactFormSchema,
  })

export const useContactSubmissions = (formId: string, filter: ContactFormSubmissionFilter, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery({
    getNextPageParam: (page: ContactFormSubmissionPage) => page.meta.nextCursor ?? null,
    initialPageParam: null as string | null,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<ContactFormSubmissionPage> =>
      ContactFormSubmissionPageSchema.parse(await api.get(withQueryParams(
        CONTACT_FORM_ROUTES.submissions(encodeURIComponent(formId)),
        { cursor: pageParam, filter, q: query.trim() },
      ))),
    queryKey: contactFormKeys.submissions(formId, filter, query),
    refetchInterval: LIST_POLL_MS,
  })
}

const useContactFormMutation = <TData, TVariables>(
  mutationFn: Parameters<typeof useApiMutation<TData, TVariables>>[0]['mutationFn'],
  options?: { keepForm?: boolean; scope?: { id: string } },
) =>
  useApiMutation<TData, TVariables>({
    mutationFn,
    onError: quiet,
    onSettled: (_data, _error, _vars, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: contactFormKeys.all }),
    onSuccess: options?.keepForm
      ? (form, _vars, { queryClient }) => {
          const record = form as ContactForm
          queryClient.setQueryData(contactFormKeys.form(record.id), record)
        }
      : undefined,
    scope: options?.scope,
  })

export const useCreateContactForm = () =>
  useContactFormMutation<ContactForm, ContactFormCreate>(
    async (api, input) => ContactFormSchema.parse(await api.post(CONTACT_FORM_ROUTES.forms, input)),
    { keepForm: true },
  )

const UPDATE_CONTACT_FORM_KEY = ['comms-contact-forms', 'update'] as const

export const useUpdateContactForm = () => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<ContactForm, Error, { id: string; patch: ContactFormUpdate; hasQueuedFollowUp?: () => boolean }>({
    mutationKey: UPDATE_CONTACT_FORM_KEY,
    mutationFn: async ({ id, patch }) => {
      await queryClient.cancelQueries({ queryKey: contactFormKeys.form(id) })
      return ContactFormSchema.parse(await api.patch(CONTACT_FORM_ROUTES.form(encodeURIComponent(id)), patch))
    },
    onError: quiet,
    onSuccess: (record, vars) => {
      // Never clobber newer unsaved local edits with an earlier PATCH response.
      if (vars.hasQueuedFollowUp?.()) return
      queryClient.setQueryData(contactFormKeys.form(record.id), record)
    },
    onSettled: (_data, error, vars) => {
      if (vars.hasQueuedFollowUp?.()) return
      if (queryClient.isMutating({ mutationKey: UPDATE_CONTACT_FORM_KEY }) > 1) return
      void queryClient.invalidateQueries({ queryKey: contactFormKeys.forms() })
      if (error) void queryClient.invalidateQueries({ queryKey: contactFormKeys.form(vars.id) })
    },
    scope: { id: 'contact-form-update' },
  })
}

export const useDeleteContactForm = () =>
  useContactFormMutation<unknown, string>(
    (api, id) => api.delete(CONTACT_FORM_ROUTES.form(encodeURIComponent(id)), { delete: true }),
  )

export const useMarkSubmissionRead = () =>
  useContactFormMutation<unknown, { formId: string; submissionId: string }>(
    (api, { formId, submissionId }) => api.patch(submissionPath(formId, submissionId), { read: true }),
  )

export const useDeleteSubmission = () =>
  useContactFormMutation<unknown, { formId: string; submissionId: string }>(
    (api, { formId, submissionId }) => api.delete(submissionPath(formId, submissionId), { delete: true }),
  )
