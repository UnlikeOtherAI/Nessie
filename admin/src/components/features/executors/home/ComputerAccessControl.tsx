import { ApiClientError } from '@nessie/client-core'
import { useTranslation } from 'react-i18next'
import { useExecutorSharing, useExecutorSharingChangeState, useUpdateExecutorSharing } from '../../../../facades/executors/sharing'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { TabBar } from '../../../primitives/TabBar'
import { SkeletonBlock } from '../../../primitives/Skeleton'
import type { ComputerSummary } from './computers-home-model'
import { useComputerWords } from './computer-presentation'

type ComputerAccessControlProps = {
  computer: ComputerSummary
  teamId?: string
  teamName: string
}

/** The existing sharing read grants the control only to this computer's administrators. */
export const ComputerAccessControl = ({ computer, teamId, teamName }: ComputerAccessControlProps) => {
  const { t } = useTranslation('computersHome')
  const words = useComputerWords()
  const sharing = useExecutorSharing(computer.id, teamId)
  const update = useUpdateExecutorSharing()
  const change = useExecutorSharingChangeState(computer.id, teamId)
  if (!teamId || (sharing.error instanceof ApiClientError && sharing.error.status === 403)) {
    return <span className="whitespace-normal text-sm text-[color:var(--tx2)]">{words.access(computer.access, teamName)}</span>
  }
  return <div className="grid gap-1" onClick={(event) => event.stopPropagation()}>
    {sharing.isPending ? <div aria-label={t('sharing.loading')} role="status">
      <SkeletonBlock className="h-11 w-36 rounded-lg" />
    </div> : sharing.isError || !sharing.data ? <div className="grid gap-1">
      <p className="text-xs text-[color:var(--danger)]" role="alert">{t('sharing.loadFailed')}</p>
      <button className="admin-button admin-button-secondary" onClick={() => void sharing.refetch()} type="button">
        {t('sharing.retry')}
      </button>
    </div> : <>
      <TabBar<'private' | 'team'>
        ariaLabel={t('sharing.label', { name: computer.name })}
        collapse="never"
        items={[
          { disabled: Boolean(change?.pending || sharing.isFetching), label: t('sharing.private'),
            title: t('sharing.privateHint'), value: 'private' },
          { disabled: Boolean(change?.pending || sharing.isFetching), label: t('sharing.team'),
            title: t('sharing.teamHint', { team: teamName }), value: 'team' },
        ]}
        onChange={(value) => {
          const enabled = value === 'team'
          if (sharing.data && enabled !== sharing.data.everyone) {
            update.mutate({ executorId: computer.id, teamId, change: { kind: 'team', enabled } })
          }
        }}
        role="radiogroup"
        size="sm"
        touchTarget
        value={sharing.data.everyone ? 'team' : 'private'}
      />
      {change?.error ? <p className="text-xs text-[color:var(--danger)]" role="alert">
        {formErrorMessage(change.error, t('sharing.saveFailed'))}
      </p> : null}
    </>}
  </div>
}
