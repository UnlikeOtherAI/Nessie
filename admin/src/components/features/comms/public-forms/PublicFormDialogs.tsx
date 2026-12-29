import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsContactList, UiLanguage } from '@nessie/schemas'

import { LANGUAGES } from '../../../../i18n/languages'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { FormDialog } from '../../../shared/FormDialog'
import { Input, Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { ContactListField, type ContactListsRead } from '../contacts/ContactListField'
import { useSendLanguage } from '../newsletter/useSendLanguage'

const OWN_LIST = '__own__'

export type NewPublicFormWords = {
  cancel: string
  create: string
  failed: string
  language: string
  languageHelp: string
  lead: string
  list: string
  listHelp: string
  listOption: (list: CommsContactList) => string
  name: string
  nameHelp: string
  ownList: (name: string) => string
  ownListUnnamed: string
  title: string
}

/** Shared "New form" dialog for both newsletter signup forms and contact forms. */
export const NewPublicFormDialog = ({
  consentRequired = false,
  createMutation,
  formatError,
  initialListId = null,
  lists,
  maxNameLength,
  onClose,
  onCreated,
  words,
}: {
  consentRequired?: boolean
  createMutation: {
    isPending: boolean
    mutateAsync: (input: { language: UiLanguage; listId: string | null; name: string }) => Promise<{ id: string }>
  }
  formatError: (error: unknown, fallback: string) => string
  initialListId?: string | null
  lists: ContactListsRead
  maxNameLength: number
  onClose: () => void
  onCreated: (id: string) => void
  words: NewPublicFormWords
}) => {
  const { t: commonT } = useTranslation('common')
  const [name, setName] = useState('')
  const [chosenList, setChosenList] = useState<string | null>(initialListId)
  const [language, setLanguage] = useState<UiLanguage>(useSendLanguage())
  const [error, setError] = useState('')
  const [attempted, setAttempted] = useState(false)
  const options = (lists.data ?? []).filter(list => !consentRequired || list.consentRequired)
  const listId = chosenList !== null && options.some((list) => list.id === chosenList) ? chosenList : OWN_LIST
  const trimmed = name.trim()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!lists.isSuccess || createMutation.isPending) return
    setAttempted(true)
    if (!trimmed) return
    setError('')
    createMutation.mutateAsync({ language, listId: listId === OWN_LIST ? null : listId, name: trimmed })
      .then((form) => onCreated(form.id))
      .catch((failure: unknown) => setError(formatError(failure, words.failed)))
  }

  return (
    <FormDialog
      cancelLabel={words.cancel}
      description={words.lead}
      error={error || null}
      onClose={onClose}
      onSubmit={submit}
      open
      pending={createMutation.isPending}
      submitDisabled={!lists.isSuccess}
      submitLabel={words.create}
      title={words.title}
    >
      <FormField error={attempted && !trimmed ? commonT('required') : undefined}
        help={words.nameHelp} label={words.name} required>
        <Input autoFocus disabled={createMutation.isPending} maxLength={maxNameLength}
          onChange={(event) => setName(event.target.value)} value={name} />
      </FormField>
      <ContactListField disabled={createMutation.isPending} help={words.listHelp} label={words.list}
        onChange={setChosenList} query={lists} required value={listId}>
        <option value={OWN_LIST}>{trimmed ? words.ownList(trimmed) : words.ownListUnnamed}</option>
        {options.map((list) => <option key={list.id} value={list.id}>{words.listOption(list)}</option>)}
      </ContactListField>
      <FormField help={words.languageHelp} label={words.language}>
        <Select disabled={createMutation.isPending}
          onChange={(event) => setLanguage(event.target.value as UiLanguage)} value={language}>
          {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.nativeName}</option>)}
        </Select>
      </FormField>
    </FormDialog>
  )
}

/** Shared destructive confirm dialog with domain-formatted refusal messages for public forms. */
export const PublicFormConfirmDialog = <TVariables,>({
  blocking = false,
  body,
  cancelLabel,
  confirmLabel,
  destructive = true,
  errorFallback,
  formatError,
  mutation,
  onClose,
  onSuccess,
  open,
  title,
  variables,
}: {
  blocking?: boolean
  body: ReactNode
  cancelLabel: string
  confirmLabel: string
  destructive?: boolean
  errorFallback: string
  formatError: (error: unknown, fallback: string) => string
  mutation: { isPending: boolean; mutateAsync: (variables: TVariables) => Promise<unknown> }
  onClose: () => void
  onSuccess: () => void
  open: boolean
  title: string
  variables: TVariables | null
}) => {
  const [error, setError] = useState('')
  return (
    <ConfirmDialog
      blocking={blocking}
      body={(
        <>
          <p>{body}</p>
          {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
        </>
      )}
      cancelLabel={cancelLabel}
      confirmLabel={confirmLabel}
      destructive={destructive}
      onCancel={() => { setError(''); onClose() }}
      onConfirm={() => {
        if (variables === null) return
        setError('')
        mutation.mutateAsync(variables)
          .then(onSuccess)
          .catch((failure: unknown) => setError(formatError(failure, errorFallback)))
      }}
      open={open}
      pending={mutation.isPending}
      title={title}
    />
  )
}
