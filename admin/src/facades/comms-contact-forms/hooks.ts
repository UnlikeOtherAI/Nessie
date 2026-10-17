import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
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

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'

/**
 * Clients › Contacts › Contact forms (docs/plans/2026-10-16-contact-forms.md).
 * The server answers the team the reader is in; nothing here names one. The
 * CRM properties a field may write to are the signup forms' own read
 * (`useSignupProperties`), because both write the same records.
 */
export const contactFormKeys = {
  all: ['comms-contact-forms'] as const,
  form: (id: string) => ['comms-contact-forms', id] as const,
  forms: () => ['comms-contact-forms', 'list'] as const,
  submissions: (formId: string, filter: ContactFormSubmissionFilter, query: string) =>
    ['comms-contact-forms', formId, 'submissions', filter, query] as const,
}

/** Messages arrive while the page is open; a half-minute is soon enough to see them. */
const LIST_POLL_MS = 30_000

const submissionPath = (formId: string, submissionId: string) =>
  CONTACT_FORM_ROUTES.submission(encodeURIComponent(formId), encodeURIComponent(submissionId))

// Each screen names a refusal beside the control that caused it, so the app-wide toast is kept off these.
const quiet = () => undefined

export const useContactForms = (enabled = true) => {
  const api = useApiClient()
  return useQuery<ContactForm[]>({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () => ContactFormsResponseSchema.parse(await api.get(CONTACT_FORM_ROUTES.forms)).forms,
    queryKey: contactFormKeys.forms(),
    refetchInterval: LIST_POLL_MS,
  })
}

export const useContactForm = (id: string | null) => {
  const api = useApiClient()
  return useQuery<ContactForm>({
    enabled: Boolean(id),
    queryFn: async () => ContactFormSchema.parse(await api.get(CONTACT_FORM_ROUTES.form(encodeURIComponent(id ?? '')))),
    queryKey: contactFormKeys.form(id ?? ''),
    refetchInterval: LIST_POLL_MS,
  })
}

/** A form's messages, a page at a time. */
export const useContactSubmissions = (formId: string, filter: ContactFormSubmissionFilter, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery({
    getNextPageParam: (page: ContactFormSubmissionPage) => page.meta.nextCursor ?? null,
    initialPageParam: null as string | null,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<ContactFormSubmissionPage> => {
      const params = new URLSearchParams({ filter })
      if (query.trim()) params.set('q', query.trim())
      if (pageParam) params.set('cursor', pageParam)
      const path = `${CONTACT_FORM_ROUTES.submissions(encodeURIComponent(formId))}?${params.toString()}`
      return ContactFormSubmissionPageSchema.parse(await api.get(path))
    },
    queryKey: contactFormKeys.submissions(formId, filter, query),
    refetchInterval: LIST_POLL_MS,
  })
}

const useRefresh = () => {
  const client = useQueryClient()
  return () => client.invalidateQueries({ queryKey: contactFormKeys.all })
}

/** A write that answers the form puts that answer on screen at once, before the refresh after it. */
const useKeepForm = () => {
  const client = useQueryClient()
  return (form: ContactForm) => client.setQueryData(contactFormKeys.form(form.id), form)
}

export const useCreateContactForm = () => {
  const api = useApiClient()
  const refresh = useRefresh()
  const keep = useKeepForm()
  return useMutation({
    mutationFn: async (input: ContactFormCreate) =>
      ContactFormSchema.parse(await api.post(CONTACT_FORM_ROUTES.forms, input)),
    onError: quiet,
    onSettled: refresh,
    onSuccess: keep,
  })
}

export const useUpdateContactForm = () => {
  const api = useApiClient()
  const refresh = useRefresh()
  const keep = useKeepForm()
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: ContactFormUpdate }) =>
      ContactFormSchema.parse(await api.patch(CONTACT_FORM_ROUTES.form(encodeURIComponent(id)), patch)),
    onError: quiet,
    onSettled: refresh,
    onSuccess: keep,
    // All field patches share one write lane, including callers in different rows.
    scope: { id: 'contact-form-update' },
  })
}

export const useDeleteContactForm = () => {
  const api = useApiClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (id: string) => api.delete(CONTACT_FORM_ROUTES.form(encodeURIComponent(id)), { delete: true }),
    onError: quiet,
    onSettled: refresh,
  })
}

/** Opening a message marks it read for the whole team. */
export const useMarkSubmissionRead = () => {
  const api = useApiClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ formId, submissionId }: { formId: string; submissionId: string }) =>
      api.patch(submissionPath(formId, submissionId), { read: true }),
    onError: quiet,
    onSettled: refresh,
  })
}

export const useDeleteSubmission = () => {
  const api = useApiClient()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ formId, submissionId }: { formId: string; submissionId: string }) =>
      api.delete(submissionPath(formId, submissionId), { delete: true }),
    onError: quiet,
    onSettled: refresh,
  })
}
