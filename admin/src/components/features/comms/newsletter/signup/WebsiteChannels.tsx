import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { NewsletterSignupForm } from '@nessie/schemas'

import { useSignupForms } from '../../../../../facades/comms-newsletter/signup-hooks'
import { formatRelativeTime } from '../../../../../i18n/formatters'
import { Icon } from '../../../../primitives/icons'
import { signupFormPath } from './signup-model'

type Installed = NewsletterSignupForm & { installation: NonNullable<NewsletterSignupForm['installation']> }

/** The site a form is named after on the Channels page: the host of the first origin it ran on. */
export const installedSite = (origin: string): string => {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/**
 * The signup forms the team lists under Channels whose snippet has run on a
 * website, most recently seen first. Such a form becomes a channel the moment
 * its script loads on a real page, before anyone signs up. A reader who may
 * not see the newsletter sees none.
 */
export const useWebsiteChannels = (): Installed[] => {
  const forms = useSignupForms()
  return useMemo(() => (forms.data ?? [])
    .filter((form): form is Installed => form.channel && form.installation !== null)
    .sort((left, right) => right.installation.lastSeenAt.localeCompare(left.installation.lastSeenAt)), [forms.data])
}

/** Where the form is live, in one sentence for its status line; before that, that it is on no website yet. */
export const FormInstallation = ({ form }: { form: Pick<NewsletterSignupForm, 'installation'> }) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const installation = form.installation
  if (!installation) return <span className="text-[color:var(--tx3)]">{t('forms.installation.none')}</span>
  const [first = '', ...more] = installation.origins
  return (
    <span>
      {t(more.length > 0 ? 'forms.installation.liveMore' : 'forms.installation.live', {
        count: more.length,
        site: installedSite(first),
        when: formatRelativeTime(installation.lastSeenAt, i18n.language),
      })}
    </span>
  )
}

/**
 * The websites among the team's channels: each installed form, named after
 * its site, opening the form. They sit under the accounts because nobody
 * answers on them; people join through them.
 */
export const WebsiteChannelRows = ({ forms }: { forms: readonly Installed[] }) => {
  const { i18n, t } = useTranslation('comms')
  if (forms.length === 0) return null
  return (
    <section aria-label={t('accounts.websites.title')}>
      <h2 className="border-b border-[color:var(--sep)] px-3 pb-1 pt-4 text-xs font-semibold text-[color:var(--tx3)]">
        {t('accounts.websites.title')}
      </h2>
      {forms.map((form) => (
        <Link className="block border-b border-[color:var(--sep)] px-3 py-3 hover:bg-[color:var(--overlay)]" key={form.id}
          to={signupFormPath(form.id)}>
          <div className="flex min-w-0 gap-2">
            <span className="flex h-5 items-center text-[color:var(--tx2)]"><Icon name="newsletter" size="sm" /></span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-[color:var(--tx)]">
                {installedSite(form.installation.origins[0] ?? '')}
              </div>
              <div className="truncate text-xs text-[color:var(--tx3)]">{form.name}</div>
              <div className="mt-1 text-xs text-[color:var(--tx3)]">
                {t('accounts.websites.seen', { when: formatRelativeTime(form.installation.lastSeenAt, i18n.language) })}
              </div>
            </div>
          </div>
        </Link>
      ))}
    </section>
  )
}
