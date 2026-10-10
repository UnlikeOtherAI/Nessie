import { useEffect, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useLeaveGuard } from '../../../../hooks/useLeaveGuard'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'

type AgentLeaveGuardProps = {
  /** True while the agent holds changes that have not been saved. */
  active: boolean
  /** Throws those changes away; leaving follows. */
  onDiscard: () => void
  /** Set by the page for a departure it makes itself — a create, a delete. */
  leaving?: RefObject<boolean>
}

/**
 * Asks before a person walks away from an agent they have changed and not
 * saved: Discard changes throws the changes away and leaves, Stay keeps the
 * screen. The agent's own tabs are one address, so moving between them never
 * asks.
 */
export const AgentLeaveGuard = ({ active, leaving, onDiscard }: AgentLeaveGuardProps) => {
  const { t } = useTranslation('agentPage')
  const blocker = useLeaveGuard(active)
  const blocked = blocker.state === 'blocked'
  const ownDeparture = blocked && Boolean(leaving?.current)

  useEffect(() => {
    if (ownDeparture) blocker.proceed?.()
  }, [blocker, ownDeparture])

  return (
    <ConfirmDialog
      body={t('save.leaveBody')}
      cancelLabel={t('save.stay')}
      confirmLabel={t('save.discard')}
      destructive
      onCancel={() => blocker.reset?.()}
      onConfirm={() => {
        onDiscard()
        blocker.proceed?.()
      }}
      open={blocked && !ownDeparture}
      title={t('save.leaveTitle')}
    />
  )
}
