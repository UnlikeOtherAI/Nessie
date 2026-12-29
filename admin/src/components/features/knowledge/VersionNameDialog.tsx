import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../shared/Dialog'
import { FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'

/**
 * A deliberate, named version: a spreadsheet's “Save version” and a
 * document's “Name this version…”. The comment is the only field, and it is
 * optional in the contract but asked for here, because a version list whose
 * entries all read “compaction” is a list nobody restores from.
 *
 * There is no retention policy and no approval gate: a version named here is
 * reachable forever, and that is the whole of this feature's safety story.
 */
export const VersionNameDialog = ({
  error,
  maxLength,
  onClose,
  onSubmit,
  open,
  pending = false,
  submitLabel,
  testId,
  title,
}: {
  error?: string
  maxLength?: number
  onClose: () => void
  onSubmit: (changeComment: string) => void
  open: boolean
  pending?: boolean
  submitLabel: string
  /** The dialog's and its submit button's test ids, `<testId>` and `<testId>-submit`. */
  testId: string
  title: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const [comment, setComment] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  return (
    <Dialog
      dismissDisabled={pending}
      initialFocusRef={inputRef}
      onClose={onClose}
      open={open}
      title={title}
    >
      <form
        className="grid gap-4 pt-3"
        data-testid={testId}
        onSubmit={(event) => {
          event.preventDefault()
          if (!pending) onSubmit(comment.trim() || t('untitledVersion'))
        }}
      >
        <FormField
          help={t('versionCommentHelp')}
          label={t('comment')}
        >
          <Input
            disabled={pending}
            maxLength={maxLength}
            onChange={(event) => setComment(event.target.value)}
            placeholder={t('versionNameExample')}
            ref={inputRef}
            value={comment}
          />
        </FormField>
        <FormError>{error}</FormError>
        <div className="flex justify-end gap-2">
          <button
            className="admin-button admin-button-secondary"
            disabled={pending}
            onClick={onClose}
            type="button"
          >
            {t('cancel')}
          </button>
          <button
            className="admin-button admin-button-primary"
            data-testid={`${testId}-submit`}
            disabled={pending}
            type="submit"
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
