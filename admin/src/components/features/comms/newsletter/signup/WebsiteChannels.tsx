import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { NewsletterSignupForm, NewsletterSignupInstallation } from '@nessie/schemas'

import { useContactForms } from '../../../../../facades/comms-contact-forms/hooks'
import { useSignupForms } from '../../../../../facades/comms-newsletter/signup-hooks'
import { formatRelativeTime } from '../../../../../i18n/formatters'
import { Icon } from '../../../../primitives/icons'
import { contactFormPath } from '../../contact-forms/contact-form-model'
import { signupFormPath } from './signup-model'

/** One form live on a website and listed under Channels: a signup form or a contact form. */
export type WebsiteChannel = {
  id: string
  installation: NewsletterSignupInstallation
  kind: 'contact' | 'signup'
  name: string
  to: string
}

/** The site a form is named after on the Channels page: the host of the first origin it ran on. */
export const installedSite = (origin: string): string => {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/**
 * The forms the team lists under Channels whose snippet has run on a
 * website, most recently seen first: contact forms by default, signup forms
 * only when the team turned that on. A form becomes a channel the moment its
 * script loads on a real page, before anyone writes in. A reader who may not
 * see a kind of form sees none of it.
 */
export const useWebsiteChannels = (): WebsiteChannel[] => {
  const signups = useSignupForms()
  const contacts = useContactForms()
  return useMemo(() => {
    const rows: WebsiteChannel[] = []
    for (const form of signups.data ?? []) {
      if (form.channel && form.installation) {
        rows.push({ id: form.id, installation: form.installation, kind: 'signup', name: form.name, to: signupFormPath(form.id) })
      }
    }
    for (const form of contacts.data ?? []) {
      if (form.channel && form.installation) {
        rows.push({ id: form.id, installation: form.installation, kind: 'contact', name: form.name, to: contactFormPath(form.id) })
      }
    }
    return rows.sort((left, right) => right.installation.lastSeenAt.localeCompare(left.installation.lastSeenAt))
  }, [contacts.data, signups.data])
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
export const WebsiteChannelRows = ({ forms }: { forms: readonly WebsiteChannel[] }) => {
  const { i18n, t } = useTranslation('comms')
  if (forms.length === 0) return null
  return (
    <section aria-label={t('accounts.websites.title')}>
      <h2 className="border-b border-[color:var(--sep)] px-3 pb-1 pt-4 text-xs font-semibold text-[color:var(--tx3)]">
        {t('accounts.websites.title')}
      </h2>
      {forms.map((form) => (
        <Link className="block border-b border-[color:var(--sep)] px-3 py-3 hover:bg-[color:var(--overlay)]" key={form.id}
          to={form.to}>
          <div className="flex min-w-0 gap-2">
            <span className="flex h-5 items-center text-[color:var(--tx2)]"><Icon name={form.kind === 'contact' ? 'message' : 'newsletter'} size="sm" /></span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-[color:var(--tx)]">
                {installedSite(form.installation.origins[0] ?? '')}
              </div>
              <div className="truncate text-xs text-[color:var(--tx3)]">{form.name}</div>
              <div className="mt-1 text-xs text-[color:var(--tx3)]">
                {t(form.kind === 'contact' ? 'accounts.websites.seenContact' : 'accounts.websites.seen',
                  { when: formatRelativeTime(form.installation.lastSeenAt, i18n.language) })}
              </div>
            </div>
          </div>
        </Link>
      ))}
    </section>
  )
}
