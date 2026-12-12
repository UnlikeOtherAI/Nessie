import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MailboxConnectionForm } from '../mailbox-connections/MailboxConnectionForm'
import { MailProviderMark } from '../../shared/MailProviderMark'
import { Icon } from '../../primitives/icons'
import { Dialog } from '../../shared/Dialog'
import { Row, RowList } from '../../shared/RowList'

type Step = 'choose' | 'gmail' | 'icloud' | 'other'

// Google's sign-in and permission picker load only when someone chooses Gmail.
const GoogleConnect = lazy(() => import('../google/GoogleConnect')
  .then(module => ({ default: module.GoogleConnect })))

/**
 * Connecting a mailbox from Mail: Gmail through Google's sign-in, any other
 * address through the address-first flow Connected accounts uses. It only asks
 * which first, then hands over to that flow unchanged — the other address's
 * flow replaces this dialog rather than stacking on it.
 */
export const ConnectMailboxDialog = ({ onClose, open }: { onClose: () => void; open: boolean }) => {
  const { t } = useTranslation('mailConnections')
  const { t: connections } = useTranslation('settingsConnections')
  const [step, setStep] = useState<Step>('choose')
  const [openedFor, setOpenedFor] = useState(open)
  // Every opening starts at the question, wherever the last one ended.
  if (open !== openedFor) {
    setOpenedFor(open)
    if (open) setStep('choose')
  }
  const gmail = step === 'gmail'

  return (
    <>
      <Dialog
        description={gmail ? connections('googlePage.description') : t('connect.question')}
        onClose={onClose}
        open={open && step !== 'other' && step !== 'icloud'}
        size={gmail ? 'lg' : 'md'}
        title={gmail ? t('connect.gmailTitle') : t('mail.connectOwn')}
      >
        {gmail ? (
          <div className="grid gap-4">
            <button
              className="inline-flex items-center gap-1 justify-self-start text-sm font-medium text-[color:var(--accent)]"
              onClick={() => setStep('choose')}
              type="button"
            >
              <Icon name="arrowLeft" size="sm" />
              {t('setup.back')}
            </button>
            <Suspense fallback={null}><GoogleConnect /></Suspense>
          </div>
        ) : (
          <RowList label={t('connect.question')}>
            <Row
              leading={<MailProviderMark address="" size={28} source="gmail" />}
              onClick={() => setStep('gmail')}
              title={t('mail.provider.gmail')}
              trailing={<Icon className="text-[color:var(--tx3)]" name="chevronRight" size="sm" />}
            >
              <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{t('connect.gmailHint')}</span>
            </Row>
            <Row leading={<MailProviderMark address="example@icloud.com" size={28} source="mailbox" />}
              onClick={() => setStep('icloud')} title={t('mail.provider.icloud')}
              trailing={<Icon name="chevronRight" size="sm" />}>
              <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{t('setup.icloudNotice')}</span>
            </Row>
            <Row
              leading={<MailProviderMark address="" size={28} source="mailbox" />}
              onClick={() => setStep('other')}
              title={t('connect.other')}
              trailing={<Icon className="text-[color:var(--tx3)]" name="chevronRight" size="sm" />}
            >
              <span className="mt-0.5 block text-xs text-[color:var(--tx3)]">{t('connect.otherHint')}</span>
            </Row>
          </RowList>
        )}
      </Dialog>
      {open && (step === 'other' || step === 'icloud') ? <MailboxConnectionForm onClose={onClose}
        scope="user" initialProvider={step === 'icloud' ? 'icloud' : undefined} startOpen /> : null}
    </>
  )
}
