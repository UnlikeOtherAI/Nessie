import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SIGNATURE_BUILTIN_FIELD_KEYS, signatureFieldKeyFromLabel, type SignatureField } from '@nessie/schemas'

import {
  useCreateSignatureField,
  useDeleteSignatureField,
  useUpdateSignatureField,
} from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Button } from '../../primitives/Button'
import { Icon } from '../../primitives/icons'
import { ConfirmMutationDialog } from '../../shared/ConfirmMutationDialog'
import { FormError } from '../../shared/FormActions'
import { Input } from '../../shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

const keyChip = (key: string) => (
  <code className="rounded bg-[color:var(--overlay-weak)] px-1.5 py-0.5 text-xs text-[color:var(--tx2)]">
    {`{${key}}`}
  </code>
)

/**
 * The merge fields a signature can carry. Name and address fill themselves;
 * every other field is a question each person answers once, and typing a label
 * here shows the `{KEY}` the template will use as it is typed. Removing a
 * field asks first, because it deletes everyone's stored answer with it.
 */
export const useSignatureFieldManager = (fields: SignatureField[]) => {
  const { t } = useTranslation('emailSignatures')
  const [label, setLabel] = useState('')
  const [removing, setRemoving] = useState<SignatureField | null>(null)
  const create = useCreateSignatureField()
  const update = useUpdateSignatureField()
  const remove = useDeleteSignatureField()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [actionError, setActionError] = useState<string | null>(null)
  const reportError = (cause: unknown) => setActionError(formErrorMessage(cause, t('fields.actionError')))

  const previewKey = signatureFieldKeyFromLabel(label)
  const taken = SIGNATURE_BUILTIN_FIELD_KEYS.some((key) => key === previewKey)
    || fields.some((field) => field.key === previewKey)
  const busy = create.isPending || update.isPending || remove.isPending
  const canAdd = Boolean(label.trim()) && !taken && !busy

  const add = () => {
    if (!canAdd) return
    setActionError(null)
    create.mutate({ label: label.trim() }, { onError: reportError, onSuccess: () => setLabel('') })
  }

  const saveLabel = (field: SignatureField) => {
    const draft = drafts[field.id]?.trim()
    if (draft === undefined || busy) return
    const clearDraft = () => setDrafts(({ [field.id]: _done, ...rest }) => rest)
    if (!draft || draft === field.label) {
      clearDraft()
      setActionError(null)
      return
    }
    setActionError(null)
    update.mutate({ fieldId: field.id, label: draft }, { onError: reportError, onSuccess: clearDraft })
  }

  return {
    t, label, setLabel, removing, setRemoving, busy, canAdd, remove, drafts, setDrafts,
    actionError, previewKey, taken, add, saveLabel,
  }
}

export const SignatureFieldsManager = ({ fields }: { fields: SignatureField[] }) => {
  const {
    t, label, setLabel, removing, setRemoving, busy, canAdd, remove, drafts, setDrafts,
    actionError, previewKey, taken, add, saveLabel,
  } = useSignatureFieldManager(fields)
  return (
    <SettingsGroup description={t('fields.description')} title={t('fields.title')}>
      <SettingsRow description={t('fields.builtin.description')} title={t('fields.builtin.fullName')}>
        {keyChip('FULL_NAME')}
      </SettingsRow>
      <SettingsRow description={t('fields.builtin.emailDescription')} title={t('fields.builtin.email')}>
        {keyChip('EMAIL')}
      </SettingsRow>
      {fields.map((field) => (
        <SettingsRow
          key={field.id}
          title={(
            <Input
              aria-label={t('fields.renameLabel', { label: field.label })}
              className="max-w-56"
              disabled={busy}
              maxLength={120}
              size="compact"
              onBlur={() => saveLabel(field)}
              onChange={(event) => setDrafts((current) => ({ ...current, [field.id]: event.target.value }))}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
              }}
              value={drafts[field.id] ?? field.label}
            />
          )}
        >
          <span className="flex items-center gap-2">
            {keyChip(field.key)}
            <Button aria-label={t('fields.remove', { label: field.label })} compact disabled={busy} onClick={() => setRemoving(field)}>
              <Icon name="trash" size="sm" />
            </Button>
          </span>
        </SettingsRow>
      ))}
      <SettingsRow
        description={
          taken
            ? t('fields.keyTaken', { key: `{${previewKey}}` })
            : previewKey
              ? t('fields.addPreview', { key: `{${previewKey}}` })
              : t('fields.addHint')
        }
        title={(
          <Input
            aria-label={t('fields.addLabel')}
            className="max-w-56"
            disabled={busy}
            maxLength={120}
            size="compact"
            onChange={(event) => setLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) add()
            }}
            placeholder={t('fields.addPlaceholder')}
            value={label}
          />
        )}
      >
        <Button
          compact
          disabled={!canAdd}
          onClick={add}
          variant="primary"
        >
          {t('fields.add')}
        </Button>
      </SettingsRow>
      {actionError ? (
        <SettingsRow title={<FormError>{actionError}</FormError>}>{null}</SettingsRow>
      ) : null}

      <ConfirmMutationDialog
        body={removing ? t('fields.removeBody', { key: `{${removing.key}}` }) : undefined}
        cancelLabel={t('fields.removeCancel')}
        confirmLabel={t('fields.removeConfirm')}
        errorFallback={t('fields.actionError')}
        mutation={remove}
        onClose={() => setRemoving(null)}
        open={removing !== null}
        title={removing ? t('fields.removeTitle', { label: removing.label }) : ''}
        variables={removing?.id ?? null}
      />
    </SettingsGroup>
  )
}
