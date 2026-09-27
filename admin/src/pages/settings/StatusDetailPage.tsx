import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { faTrash } from '@fortawesome/free-solid-svg-icons'
import { useNavigate, useParams } from 'react-router-dom'
import {
  useActivateStatus,
  useCreateStatusSchedule,
  useDeleteStatus,
  useDeleteStatusSchedule,
  useStatuses,
  useUpdateStatus,
} from '../../facades/statuses/hooks'
import { toFormErrors } from '../../facades/forms/form-errors'
import type { PageHeaderAction } from '../../components/shared/ResponsivePageHeader'
import { Card } from '../../components/shared/Card'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { FormActions, FormError } from '../../components/shared/FormActions'
import { FormField } from '../../components/shared/FormField'
import { Input } from '../../components/shared/FormControls'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { Pill } from '../../components/primitives/Pill'
import { SectionLabel } from '../../components/primitives/SectionLabel'
import { StatusEmojiPicker } from './statuses/StatusEmojiPicker'
import { StatusScheduleForm } from './statuses/StatusScheduleForm'

/**
 * One status: what it is called and the schedules that turn it on.
 *
 * Reached by opening a row in the Status table. "Set active" and Delete are
 * the screen's own header actions rather than controls buried in the editor,
 * so what changes the world sits apart from what edits a draft.
 *
 * A status can also store a response agent, its instructions and contact
 * rules. Nothing reads them yet — inbound messages are not routed by them —
 * so they are not offered here (plan §9; whether to build that or drop the
 * fields is §12.7). They are hidden, not deleted: a save sends only what this
 * screen edits, and the service leaves every field it is not sent alone.
 */
export const StatusDetailPage = () => {
  const navigate = useNavigate()
  const { statusId } = useParams<{ statusId?: string }>()
  const statuses = useStatuses()
  const statusRows = useMemo(() => statuses.data ?? [], [statuses.data])
  const status = statusRows.find((candidate) => candidate.id === statusId)

  const updateStatus = useUpdateStatus()
  const deleteStatus = useDeleteStatus()
  const activateStatus = useActivateStatus()
  const createSchedule = useCreateStatusSchedule()
  const deleteSchedule = useDeleteStatusSchedule()

  const [label, setLabel] = useState('')
  const [emoji, setEmoji] = useState('')
  const [saveError, setSaveError] = useState<string | undefined>(undefined)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  // Seed the editor once per status (key on id only). Keying on every field
  // would let a background ['statuses'] refetch — e.g. after toggling active —
  // overwrite the reader's in-progress edits.
  useEffect(() => {
    setLabel(status?.label ?? '')
    setEmoji(status?.emoji ?? '')
    setSaveError(undefined)
    setConfirmingDelete(false)
    // The fields are read at this render, never depended on — see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.id])

  const backToList = () => void navigate('/settings/status')

  if (!status) {
    // The header is rendered here too: loading, failure and not-found are
    // states of this screen, and a phone with no header has no Back at all.
    return (
      <SettingsPanel backLabel="Back to Status" eyebrow="Status" onBack={backToList} title="Status">
        <QueryState
          className="py-12"
          emptyLabel="This status could not be found. It may have been deleted."
          errorLabel="Could not load statuses."
          isEmpty
          loadingLabel="Loading status…"
          query={statuses}
        >
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
  }

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!label.trim()) return
    setSaveError(undefined)
    try {
      await updateStatus.mutateAsync({
        emoji: emoji.trim() || null,
        label: label.trim(),
        statusId: status.id,
      })
    } catch (error) {
      const { fieldErrors, formError } = toFormErrors(error)
      setSaveError(fieldErrors.label ?? formError ?? 'Failed to save status.')
    }
  }

  const remove = async () => {
    setConfirmingDelete(false)
    await deleteStatus.mutateAsync(status.id)
    void navigate('/settings/status', { replace: true })
  }

  const actions: PageHeaderAction[] = [
    {
      icon: faTrash,
      id: 'delete-status',
      label: deleteStatus.isPending ? 'Deleting…' : 'Delete status',
      onSelect: () => setConfirmingDelete(true),
      priority: 10,
    },
    ...(status.activeNow
      ? []
      : [{
        id: 'set-active',
        label: 'Set active',
        onSelect: () => activateStatus.mutate(status.id),
        primary: true,
        priority: 100,
      } satisfies PageHeaderAction]),
  ]

  return (
    <SettingsPanel
      actions={actions}
      backLabel="Back to Status"
      eyebrow="Status"
      onBack={backToList}
      subtitle={
        <div className="flex flex-wrap items-center gap-2">
          <Pill height="control" tone={status.activeNow ? 'success' : 'muted'} uppercase={false}>
            {status.activeNow ? 'Currently visible' : 'Not currently visible'}
          </Pill>
          <p className="text-sm text-[color:var(--tx3)]">
            {status.schedules.length} schedule{status.schedules.length === 1 ? '' : 's'}
          </p>
        </div>
      }
      title={status.label}
    >
      <div className="grid max-w-3xl gap-4">
        <Card as="section">
          <form className="grid gap-4" onSubmit={save}>
            <SectionLabel>Status detail</SectionLabel>
            <div className="grid gap-3 md:grid-cols-[90px_minmax(0,1fr)]">
              <FormField label="Icon">
                <StatusEmojiPicker label="Status icon" onChange={setEmoji} value={emoji} />
              </FormField>
              <FormField label="Label">
                <Input
                  onChange={(event) => setLabel(event.target.value)}
                  placeholder="Status label"
                  value={label}
                />
              </FormField>
            </div>
            <FormError>{saveError}</FormError>
            <FormActions>
              <button className="admin-button admin-button-primary" type="submit">
                Save status
              </button>
            </FormActions>
          </form>
        </Card>

        <StatusScheduleForm
          createSchedule={createSchedule}
          deleteSchedule={deleteSchedule}
          selectedStatus={status}
        />
      </div>

      <ConfirmDialog
        body={status.rules.length > 0
          ? 'This also removes its schedules and the contact rules saved with it.'
          : 'This also removes its schedules.'}
        confirmLabel="Delete"
        destructive
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => void remove()}
        open={confirmingDelete}
        pending={deleteStatus.isPending}
        title={`Delete "${status.label}"?`}
      />
    </SettingsPanel>
  )
}
