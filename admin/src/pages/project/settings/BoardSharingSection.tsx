import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ResourceShareAccess } from '@nessie/schemas'
import { DataTable } from '../../../components/shared/DataTable'
import { Dialog } from '../../../components/shared/Dialog'
import { EmptyState } from '../../../components/shared/EmptyState'
import { FormActions, FormError } from '../../../components/shared/FormActions'
import { FormField } from '../../../components/shared/FormField'
import { Select } from '../../../components/shared/FormControls'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { useBoardSharing, type TeamChoice } from '../../../facades/boards/sharing'

const teamName = (team: TeamChoice) => (team.orgName ? `${team.orgName} / ${team.label}` : team.label)

export const BoardSharingSection = ({ boardId, projectId }: { boardId: string; projectId: string }) => {
  const { t } = useTranslation('projects')
  const { query, save } = useBoardSharing(projectId, boardId)
  const [dialog, setDialog] = useState<TeamChoice | 'new' | null>(null)
  const shared = query.data?.teams.filter((team) => team.access !== null) ?? []
  const available = query.data?.teams.filter((team) => team.canGrant && team.access === null) ?? []

  const open = (team: TeamChoice | 'new') => {
    save.reset()
    setDialog(team)
  }
  const add = (
    <button
      className="admin-button admin-button-primary pointer-coarse:min-h-11"
      type="button"
      disabled={!available.length}
      onClick={() => open('new')}
    >
      {t(shared.length ? 'boardSharing.share' : 'boardSharing.first')}
    </button>
  )

  return (
    <Section
      title={t('boardSharing.title')}
      description={t('boardSharing.intro')}
      actions={query.isSuccess && shared.length > 0 && available.length > 0 ? add : undefined}
    >
      <QueryState
        query={query}
        loadingLabel={t('boardSettings.loading')}
        errorLabel={t('boardSettings.loadError')}
      >
        {() =>
          shared.length ? (
            <DataTable<TeamChoice>
              expandable={false}
              stackBelowSm
              label={t('boardSharing.sharedTeams')}
              rows={shared}
              rowKey={(team) => team.teamId}
              columns={[
                {
                  key: 'team',
                  header: t('boardSharing.team'),
                  render: (team) => (
                    <div className="grid gap-0.5 break-words">
                      <span className="font-medium">{team.label}</span>
                      {team.orgName && (
                        <span className="text-xs text-[color:var(--tx3)]">{team.orgName}</span>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'access',
                  header: t('boardSharing.access'),
                  render: (team) => t(team.access === 'write' ? 'boardSharing.write' : 'boardSharing.read'),
                },
                {
                  key: 'actions',
                  header: t('boardDirectory.actions'),
                  headerSrOnly: true,
                  align: 'right',
                  render: (team) => (
                    <button
                      className="admin-link pointer-coarse:min-h-11"
                      type="button"
                      onClick={() => open(team)}
                      aria-label={t('boardSharing.editTeam', { team: teamName(team) })}
                    >
                      {t('boardSharing.edit')}
                    </button>
                  ),
                },
              ]}
            />
          ) : (
            <EmptyState
              className="text-center"
              action={add}
              hint={available.length ? undefined : t('boardSharing.empty')}
            >
              {t('boardSharing.notShared')}
            </EmptyState>
          )
        }
      </QueryState>
      {dialog && query.data && (
        <SharingDialog
          existing={dialog === 'new' ? undefined : dialog}
          available={available}
          canEdit={query.data.canEdit}
          pending={save.isPending}
          failed={save.isError}
          onClose={() => setDialog(null)}
          onSave={(team, access) =>
            save.mutate(
              {
                organizationId: team.organizationId,
                teamId: team.teamId,
                previousAccess: team.access,
                access,
              },
              { onSuccess: () => setDialog(null) },
            )
          }
        />
      )}
    </Section>
  )
}

type SharingDialogProps = {
  existing?: TeamChoice
  available: TeamChoice[]
  canEdit: boolean
  pending: boolean
  failed: boolean
  onClose: () => void
  onSave: (team: TeamChoice, access: ResourceShareAccess | null) => void
}

const SharingDialog = ({
  existing,
  available,
  canEdit,
  pending,
  failed,
  onClose,
  onSave,
}: SharingDialogProps) => {
  const { t } = useTranslation('projects')
  const [teamId, setTeamId] = useState('')
  const [access, setAccess] = useState<ResourceShareAccess | ''>(existing?.access ?? 'read')
  const team = existing ?? available.find((candidate) => candidate.teamId === teamId)
  const canWrite = canEdit && Boolean(team?.canGrant)
  const canSave =
    team &&
    !pending &&
    (access || null) !== team.access &&
    (!access || team.canGrant) &&
    (access !== 'write' || canWrite)

  return (
    <Dialog
      open
      onClose={onClose}
      dismissDisabled={pending}
      title={t(existing ? 'boardSharing.edit' : 'boardSharing.share')}
      description={existing ? teamName(existing) : undefined}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (canSave) onSave(team, access || null)
        }}
      >
        {!existing && (
          <FormField label={t('boardSharing.team')}>
            <Select
              value={teamId}
              disabled={pending}
              required
              onChange={(event) => setTeamId(event.target.value)}
            >
              <option value="">{t('boardSharing.choose')}</option>
              {available.map((candidate) => (
                <option key={candidate.teamId} value={candidate.teamId}>
                  {teamName(candidate)}
                </option>
              ))}
            </Select>
          </FormField>
        )}
        <FormField label={t('boardSharing.access')}>
          <Select
            value={access}
            disabled={pending}
            onChange={(event) => setAccess(event.target.value as ResourceShareAccess | '')}
          >
            <option value="read" disabled={existing && !existing.canGrant}>
              {t('boardSharing.read')}
            </option>
            {(canEdit || existing?.access === 'write') && (
              <option value="write" disabled={Boolean(existing && !canWrite)}>
                {t('boardSharing.write')}
              </option>
            )}
            {existing && <option value="">{t('boardSharing.none')}</option>}
          </Select>
        </FormField>
        <FormError>{failed ? t('boardSettings.saveError') : undefined}</FormError>
        <FormActions>
          <button type="button" className="admin-button" disabled={pending} onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="admin-button admin-button-primary" disabled={!canSave}>
            {t(existing ? 'comments.save' : 'boardSharing.share')}
          </button>
        </FormActions>
      </form>
    </Dialog>
  )
}
