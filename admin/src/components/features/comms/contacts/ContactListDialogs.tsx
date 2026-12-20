import { ApiClientError } from '@nessie/client-core'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useAddContactListMembers, useCreateContactList, useDeleteContactList, type CommsContactList,
} from '../../../../facades/comms-contact-lists/hooks'
import { ConfirmMutationDialog } from '../../../shared/ConfirmMutationDialog'
import { Input } from '../../../shared/FormControls'
import { FormDialog } from '../../../shared/FormDialog'
import { FormField } from '../../../shared/FormField'
import { newListNameTaken, type ListChoice } from '../add-contacts/add-contacts-model'
import { ListChooser } from '../add-contacts/ListChooser'

const taken = (failure: unknown): boolean =>
  failure instanceof ApiClientError && failure.code === 'CONTACT_LIST_NAME_TAKEN'

/** Making a new list. Refuses duplicate names before creating. */
export const NewListDialog = ({ lists, onClose, onCreated }: {
  lists: ReadonlyArray<Pick<CommsContactList, 'id' | 'name'>>
  onClose: () => void
  onCreated?: ((id: string) => void) | undefined
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: commonT } = useTranslation('common')
  const create = useCreateContactList()
  const [name, setName] = useState('')
  const [failure, setFailure] = useState<'failed' | 'taken' | null>(null)
  const [showRequired, setShowRequired] = useState(false)
  const [created, setCreated] = useState(false)
  const pending = create.isPending
  const clash = !pending && !created && newListNameTaken(lists, name)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending || created) return
    if (!name.trim()) { setShowRequired(true); return }
    if (clash) return
    setShowRequired(false)
    setFailure(null)
    try {
      const made = await create.mutateAsync(name.trim())
      setCreated(true)
      onCreated?.(made.id)
      onClose()
    } catch (error) {
      setFailure(taken(error) ? 'taken' : 'failed')
    }
  }
  return (
    <FormDialog
      cancelLabel={t('lists.new.cancel')}
      description={t('lists.new.lead')}
      error={failure === 'failed' ? t('lists.new.failed') : null}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      open
      pending={pending}
      pendingLabel={t('lists.new.pending')}
      submitDisabled={clash}
      submitLabel={t('lists.new.submit')}
      title={t('lists.new.title')}
    >
      <FormField
        error={!name.trim() && showRequired ? commonT('required')
          : clash || failure === 'taken' ? t('lists.new.taken', { name: name.trim() }) : undefined}
        label={t('lists.new.name')}
        required
      >
        <Input
          autoFocus
          disabled={pending}
          maxLength={120}
          onChange={(event) => { setName(event.target.value); setFailure(null); setShowRequired(false) }}
          placeholder={t('lists.new.placeholder')}
          required
          value={name}
        />
      </FormField>
    </FormDialog>
  )
}

/** Deleting a list takes the list away and nobody in it. */
export const DeleteListDialog = ({ list, onClose, onDeleted }: {
  list: Pick<CommsContactList, 'count' | 'id' | 'name'>
  onClose: () => void
  onDeleted?: (() => void) | undefined
}) => {
  const { t } = useTranslation('commsCrm')
  const remove = useDeleteContactList()
  return (
    <ConfirmMutationDialog
      body={<p>{t('lists.delete.body')}</p>}
      cancelLabel={t('lists.new.cancel')}
      confirmLabel={t('lists.delete.confirm')}
      errorFallback={t('lists.delete.failed')}
      mutation={remove}
      onClose={onClose}
      onSuccess={onDeleted}
      open
      title={t('lists.delete.title', { name: list.name })}
      variables={list.id}
    />
  )
}

/** Putting one person in a list: which list, or a new one named here. */
export const AddToListDialog = ({ lists, name, onClose, recordId }: {
  lists: readonly CommsContactList[]
  /** Who is being added, for the title. */
  name: string
  onClose: () => void
  recordId: string
}) => {
  const { t } = useTranslation('commsCrm')
  const { t: commonT } = useTranslation('common')
  const create = useCreateContactList()
  const add = useAddContactListMembers()
  const [choice, setChoice] = useState<ListChoice>(() =>
    lists[0] ? { id: lists[0].id, kind: 'existing' } : { kind: 'new', name: '' })
  const [failure, setFailure] = useState<'failed' | 'taken' | null>(null)
  const [nameError, setNameError] = useState('')
  const [completed, setCompleted] = useState(false)
  const pending = create.isPending || add.isPending
  const clash = !pending && !completed && choice.kind === 'new' && newListNameTaken(lists, choice.name)
  const ready = choice.kind === 'existing' || (choice.kind === 'new' && choice.name.trim().length > 0 && !clash)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending || completed) return
    if (choice.kind === 'new' && !choice.name.trim()) { setNameError(commonT('required')); return }
    if (!ready) return
    setNameError('')
    setFailure(null)
    try {
      let id = choice.kind === 'existing' ? choice.id : ''
      if (choice.kind === 'new') {
        id = (await create.mutateAsync(choice.name.trim())).id
        // A second press fills the list this one made.
        setChoice({ id, kind: 'existing' })
      }
      await add.mutateAsync({ id, recordIds: [recordId] })
      setCompleted(true)
      onClose()
    } catch (error) {
      setFailure(taken(error) ? 'taken' : 'failed')
    }
  }
  return (
    <FormDialog
      cancelLabel={t('lists.new.cancel')}
      error={failure === 'taken' && choice.kind === 'new' ? t('lists.new.taken', { name: choice.name.trim() })
        : failure ? t('lists.addOne.failed') : null}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      open
      pending={pending}
      pendingLabel={t('lists.addOne.pending')}
      submitDisabled={clash}
      submitLabel={t('lists.addOne.submit')}
      title={t('lists.addOne.title', { name })}
    >
      <ListChooser allowNone={false} disabled={pending || completed} lists={lists} nameError={nameError}
        onChange={(next) => { setChoice(next); setFailure(null); setNameError('') }} value={choice} />
    </FormDialog>
  )
}
