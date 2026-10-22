import { ApiClientError } from '@nessie/client-core'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useAddContactListMembers, useCreateContactList, useDeleteContactList, type CommsContactList,
} from '../../../../facades/comms-contact-lists/hooks'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { newListNameTaken, type ListChoice } from '../add-contacts/add-contacts-model'
import { ListChooser } from '../add-contacts/ListChooser'

const taken = (failure: unknown): boolean =>
  failure instanceof ApiClientError && failure.code === 'CONTACT_LIST_NAME_TAKEN'

/**
 * Making a new list. It is opened once it is made, so the next thing to do —
 * put people in it — is on screen. A name the team already uses is refused
 * here, where it can still be changed. A list is renamed on its own page, by
 * pressing its name.
 */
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
  const pending = create.isPending
  const clash = newListNameTaken(lists, name)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
    if (!name.trim()) { setShowRequired(true); return }
    if (clash) return
    setShowRequired(false)
    setFailure(null)
    try {
      onCreated?.((await create.mutateAsync(name.trim())).id)
      onClose()
    } catch (error) {
      setFailure(taken(error) ? 'taken' : 'failed')
    }
  }
  return (
    <Dialog description={t('lists.new.lead')} dismissDisabled={pending} onClose={onClose} open
      title={t('lists.new.title')}>
      <form className="grid gap-4 pt-4" noValidate onSubmit={(event) => void submit(event)}>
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
        <FormError>{failure === 'failed' ? t('lists.new.failed') : undefined}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose} type="button">
            {t('lists.new.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={pending || clash} type="submit">
            {t(pending ? 'lists.new.pending' : 'lists.new.submit')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}

/** Deleting a list takes the list away and nobody in it: the sentence says so before the button does. */
export const DeleteListDialog = ({ list, onClose, onDeleted }: {
  list: Pick<CommsContactList, 'count' | 'id' | 'name'>
  onClose: () => void
  onDeleted?: (() => void) | undefined
}) => {
  const { t } = useTranslation('commsCrm')
  const remove = useDeleteContactList()
  const [failed, setFailed] = useState(false)
  return (
    <ConfirmDialog
      body={<>
        <p>{t('lists.delete.body')}</p>
        {failed ? <p className="pt-2 text-[color:var(--danger-text)]" role="alert">{t('lists.delete.failed')}</p> : null}
      </>}
      cancelLabel={t('lists.new.cancel')}
      confirmLabel={t('lists.delete.confirm')}
      destructive
      onCancel={onClose}
      onConfirm={() => {
        setFailed(false)
        // Awaited rather than given callbacks: the list leaving the team's lists can
        // unmount this dialog before a callback bound to it would run.
        void remove.mutateAsync(list.id).then(() => { onDeleted?.(); onClose() }, () => setFailed(true))
      }}
      open
      pending={remove.isPending}
      title={t('lists.delete.title', { name: list.name })}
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
  const pending = create.isPending || add.isPending
  const clash = choice.kind === 'new' && newListNameTaken(lists, choice.name)
  const ready = choice.kind === 'existing' || (choice.kind === 'new' && choice.name.trim().length > 0 && !clash)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pending) return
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
      onClose()
    } catch (error) {
      setFailure(taken(error) ? 'taken' : 'failed')
    }
  }
  return (
    <Dialog dismissDisabled={pending} onClose={onClose} open title={t('lists.addOne.title', { name })}>
      <form className="grid gap-4 pt-4" onSubmit={(event) => void submit(event)}>
        <ListChooser allowNone={false} disabled={pending} lists={lists}
          nameError={nameError}
          onChange={(next) => { setChoice(next); setFailure(null); setNameError('') }} value={choice} />
        <FormError>
          {failure === 'taken' && choice.kind === 'new' ? t('lists.new.taken', { name: choice.name.trim() })
            : failure ? t('lists.addOne.failed') : undefined}
        </FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={pending} onClick={onClose} type="button">
            {t('lists.new.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={pending || clash} type="submit">
            {t(pending ? 'lists.addOne.pending' : 'lists.addOne.submit')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
