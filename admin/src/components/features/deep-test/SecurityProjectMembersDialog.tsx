import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { UserRecord } from '../../../lib/api-client'
import type { Recipient } from '../../../lib/channel-compose-recipients'
import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { Dialog } from '../../shared/Dialog'
import { FormActions } from '../../shared/FormActions'
import { RecipientBar } from '../../shared/RecipientBar'
import type { AccessPerson } from '../../../lib/deep-test-model'

type SecurityProjectMembersDialogProps = {
  members: readonly AccessPerson[]
  onAdd: (userId: string) => Promise<void>
  onClose: () => void
  onRemove: (userId: string) => Promise<void>
  open: boolean
  users: UserRecord[]
}

const stateTone = (state: AccessPerson['state']) => {
  if (state === 'verified') return 'success' as const
  if (state === 'refused') return 'danger' as const
  if (state === 'checking') return 'info' as const
  return 'muted' as const
}

export const SecurityProjectMembersDialog = ({
  members,
  onAdd,
  onClose,
  onRemove,
  open,
  users,
}: SecurityProjectMembersDialogProps) => {
  const { t } = useTranslation('deepTest')
  const { t: common } = useTranslation('common')
  const { t: projects } = useTranslation('projects')
  const [selected, setSelected] = useState<Recipient[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const memberIds = useMemo(() => new Set(members.map((member) => member.id)), [members])
  const availableUsers = useMemo(
    () => users.filter((user) => !memberIds.has(user.id)),
    [memberIds, users],
  )

  const addSelected = async () => {
    if (selected.length === 0) return
    setBusy(true)
    setError(null)
    try {
      for (const person of selected) {
        await onAdd(person.id)
      }
      setSelected([])
    } catch (err) {
      setError(err instanceof Error ? err.message : common('forms.actionFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog dismissDisabled={busy} onClose={onClose} open={open} size="md" title={t('access.people.title')}>
      <div className="grid gap-4">
        <Notice tone="neutral">{t('new.people.note')}</Notice>

        <ul className="grid divide-y divide-[color:var(--sep)] rounded-lg border border-[color:var(--sep)]">
          {members.map((member) => (
            <li className="flex items-center justify-between gap-3 px-3 py-2.5" key={member.id}>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-[color:var(--tx)]">{member.name}</p>
              </div>
              <div className="flex items-center gap-2">
                <Pill tone={stateTone(member.state)} uppercase={false}>
                  {t(`access.people.state.${member.state}`)}
                </Pill>
                {members.length > 1 ? (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setBusy(true)
                      setError(null)
                      void onRemove(member.id)
                        .catch((err) => setError(err instanceof Error ? err.message : common('forms.actionFailed')))
                        .finally(() => setBusy(false))
                    }}
                    compact
                    variant="secondary"
                  >
                    {projects('membersDialog.remove')}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>

        {availableUsers.length > 0 ? (
          <div className="grid gap-2">
            <RecipientBar
              agents={[]}
              closeAfterSelection
              disabled={busy}
              label={t('new.people.people')}
              onChange={setSelected}
              placeholder={t('new.people.search')}
              recipients={selected}
              token={null}
              users={availableUsers}
            />
            {selected.length > 0 ? (
              <div>
                <Button disabled={busy} loading={busy} onClick={() => void addSelected()} variant="primary">
                  {projects('membersDialog.add')}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}

        <FormActions>
          <Button onClick={onClose}>{common('close')}</Button>
        </FormActions>
      </div>
    </Dialog>
  )
}
