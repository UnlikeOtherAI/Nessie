import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { SessionDebugCode } from '../../components/shared/SessionDebugCode'

export const SessionDebugPage = () => {
  const { t } = useTranslation('operations')
  const [open, setOpen] = useState(true)
  return <SettingsPanel title={t('adminPages.sessionDebug')} actions={[{
    id: 'create-login-code', priority: 100, label: t('adminPages.sessionDebug'), onSelect: () => setOpen(true),
  }]}><SessionDebugCode open={open} onClose={() => setOpen(false)} /></SettingsPanel>
}
