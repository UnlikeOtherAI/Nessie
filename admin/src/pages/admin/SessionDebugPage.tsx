import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../components/shared/EmptyState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { SessionDebugCode } from '../../components/shared/SessionDebugCode'

export const SessionDebugPage = () => {
  const { t } = useTranslation('operations')
  const { t: commonT } = useTranslation('common')
  const [open, setOpen] = useState(true)
  return (
    <SettingsPanel
      title={t('adminPages.sessionDebug')}
      actions={[{
        id: 'create-login-code',
        priority: 100,
        label: commonT('sessionDebug.create'),
        onSelect: () => setOpen(true),
      }]}
    >
      {!open ? (
        <EmptyState
          action={(
            <button
              className="admin-button admin-button-primary"
              onClick={() => setOpen(true)}
              type="button"
            >
              {commonT('sessionDebug.create')}
            </button>
          )}
          title={commonT('sessionDebug.title')}
        >
          {t('adminPages.sessionDebugDescription')}
        </EmptyState>
      ) : null}
      <SessionDebugCode open={open} onClose={() => setOpen(false)} />
    </SettingsPanel>
  )
}
