import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon, type IconName } from '../../../primitives/icons'
import { Dialog } from '../../../shared/Dialog'
import { CommsProviderMark } from '../../../shared/CommsProviderMark'

/** The networks a channel can be on, as the marks the Inbox draws for them. */
const PROVIDERS = ['email', 'facebook', 'instagram', 'sms', 'whatsapp'] as const

/** One of the three things Clients does: a mark, a line and a sentence. */
const Point = ({ body, icon, title, trailing }: {
  body: string
  icon: IconName
  title: string
  trailing?: ReactNode
}) => (
  <div className="flex items-start gap-3">
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[color:var(--accent-soft)] text-[color:var(--accent)]"
    >
      <Icon name={icon} size="md" />
    </span>
    <div className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm font-semibold text-[color:var(--tx)]">{title}</span>
        {trailing}
      </div>
      <p className="text-sm text-[color:var(--tx2)]">{body}</p>
    </div>
  </div>
)

/**
 * The introduction a person meets when they open Clients while nothing is
 * set up (docs/plans/2026-09-28-comms/dashboard.md §7): what the section is,
 * in three points, and the one choice that follows — start the free month,
 * or go back to where they came from. Nothing but starting the trial opens
 * the section; closing the dialog any other way is the same as Go back.
 */
export const ClientsIntroDialog = ({ onBack, onStart, open }: {
  onBack: () => void
  onStart: () => void
  open: boolean
}) => {
  const { t } = useTranslation('comms')
  return (
    <Dialog
      blocking
      description={t('setup.intro.lead')}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button className="admin-button admin-button-secondary" data-testid="clients-intro-back" onClick={onBack}
            type="button">
            {t('setup.intro.back')}
          </button>
          <button className="admin-button admin-button-primary" data-testid="clients-intro-start" onClick={onStart}
            type="button">
            {t('setup.intro.trial')}
          </button>
        </div>
      )}
      onClose={onBack}
      open={open}
      size="lg"
      title={t('setup.intro.title')}
    >
      <div className="grid gap-5 py-1" data-testid="clients-intro">
        <Point
          body={t('setup.intro.inbox.body')}
          icon="inbox"
          title={t('setup.intro.inbox.title')}
          trailing={(
            <span className="flex items-center gap-1.5">
              {PROVIDERS.map((provider) => <CommsProviderMark key={provider} labelled provider={provider} size={16} />)}
            </span>
          )}
        />
        <Point body={t('setup.intro.agents.body')} icon="bot" title={t('setup.intro.agents.title')} />
        <Point body={t('setup.intro.records.body')} icon="contacts" title={t('setup.intro.records.title')} />
        <p className="text-xs text-[color:var(--tx3)]">{t('setup.intro.trialNote')}</p>
      </div>
    </Dialog>
  )
}
