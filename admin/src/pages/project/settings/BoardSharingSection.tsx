import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ResourceShareAccess } from '@nessie/schemas'
import { FormError, FormSuccess } from '../../../components/shared/FormActions'
import { FormField } from '../../../components/shared/FormField'
import { Select } from '../../../components/shared/FormControls'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { useBoardSharing, type TeamChoice } from '../../../facades/boards/sharing'

export const BoardSharingSection = ({ boardId, projectId }: { boardId: string; projectId: string }) => {
  const { t } = useTranslation('projects')
  const { query, save } = useBoardSharing(projectId, boardId)
  const [selected, setSelected] = useState('')
  const team = query.data?.teams.find((item) => item.teamId === selected)
  return (
    <Section title={t('boardSharing.title')} description={t('boardSharing.intro')}>
      <QueryState
        query={query}
        loadingLabel={t('boardSettings.loading')}
        errorLabel={t('boardSettings.loadError')}
      >
        {() =>
          query.data?.teams.length ? (
            <div className="grid max-w-lg gap-4">
              <FormField label={t('boardSharing.team')}>
                <Select
                  value={selected}
                  disabled={save.isPending}
                  onChange={(e) => {
                    setSelected(e.target.value)
                    save.reset()
                  }}
                >
                  <option value="">{t('boardSharing.choose')}</option>
                  {query.data.teams.map((item) => (
                    <option key={item.teamId} value={item.teamId}>
                      {item.orgName ? `${item.orgName} / ${item.label}` : item.label}
                    </option>
                  ))}
                </Select>
              </FormField>
              {team && (
                <TeamAccessField
                  key={team.teamId + team.access}
                  team={team}
                  canEdit={query.data.canEdit}
                  pending={save.isPending}
                  onSave={(access) =>
                    save.mutate({
                      organizationId: team.organizationId,
                      teamId: team.teamId,
                      previousAccess: team.access,
                      access,
                    })
                  }
                />
              )}
              <FormError>{save.isError ? t('boardSettings.saveError') : undefined}</FormError>
              <FormSuccess>{save.isSuccess ? t('boardSettings.saved') : undefined}</FormSuccess>
            </div>
          ) : (
            <p>{t('boardSharing.empty')}</p>
          )
        }
      </QueryState>
    </Section>
  )
}

const TeamAccessField = ({
  team,
  canEdit,
  pending,
  onSave,
}: {
  team: TeamChoice
  canEdit: boolean
  pending: boolean
  onSave: (mode: ResourceShareAccess | null) => void
}) => {
  const { t } = useTranslation('projects')
  const [access, setAccess] = useState<ResourceShareAccess | ''>(team.access ?? '')
  return (
    <>
      <FormField label={t('boardSharing.access')}>
        <Select
          value={access}
          disabled={pending}
          onChange={(e) => setAccess(e.target.value as ResourceShareAccess | '')}
        >
          <option value="">{t('boardSharing.none')}</option>
          <option value="read" disabled={!team.canGrant}>
            {t('boardSharing.read')}
          </option>
          {(canEdit || team.access === 'write') && (
            <option value="write" disabled={!canEdit || !team.canGrant}>
              {t('boardSharing.write')}
            </option>
          )}
        </Select>
      </FormField>
      <div>
        <button
          className="admin-button"
          type="button"
          disabled={pending || access === (team.access ?? '')}
          onClick={() => onSave(access || null)}
        >
          {t('comments.save')}
        </button>
      </div>
    </>
  )
}
