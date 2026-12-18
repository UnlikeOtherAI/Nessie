import { Skeleton } from '../../primitives/Skeleton'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useContact, useManagesEndpoint } from '../../../facades/comms-contacts/hooks'
import { useCommsConversation } from '../../../facades/comms/hooks'
import { useNow } from '../../../hooks/useNow'
import { useSearchParamPatch } from '../../../hooks/useUrlParams'
import { formatRelativeTime } from '../../../i18n/formatters'
import { QueryState } from '../../shared/QueryState'
import { ContactDialogs } from './contacts/ContactDialogs'
import { ContactNotices } from './contacts/ContactNotices'
import { channelKey, contactHomePath, standingEndpoint } from './contacts/contact-presentation'
import { identityLinkLabel } from './contacts/IdentityRow'
import { customerLastActiveAt } from './customer-activity'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { ConversationSalesStage } from './ConversationSalesStage'
import { NessieSupportReporterFacts } from './NessieSupportReporterFacts'

const PROVIDER_KEYS = { deepcrm: 'settings.deepCrm', hubspot: 'settings.hubSpot' } as const

/**
 * Who the conversation is with (contact-identities/surfaces.md §7): the
 * conversation's contact and the doorway to the page about them — their
 * person page once linked, else the contact's own — the other channels the same
 * person reached us on, their CRM record or the way to link one, and the
 * contact's open suggestions — "this may be the same person as …" asked at the
 * moment someone is reading them. A stream that reached no identity has no
 * contact and offers nothing to act on.
 */
export const CustomerContextPanel = ({ conversationId }: { conversationId: string }) => {
  const { t, i18n } = useTranslation('commsCrm')
  const { t: tComms } = useTranslation('comms')
  const navigate = useOpenRoute()
  const [, open] = useSearchParamPatch()
  const conversation = useCommsConversation(conversationId)
  // Re-read each minute, so "Last active 5 min ago" ages while the panel stays open.
  useNow(60_000)
  const summary = conversation.data?.conversation.contact ?? null
  const detail = useContact(summary?.id ?? null)
  const manages = useManagesEndpoint()
  const contact = detail.data?.status === 'ready' ? detail.data.contact : null
  const provider = conversation.data?.conversation.provider
  const streamIdentities = conversation.data?.conversation.streams
    .map((stream) => ({ stream, identity: contact?.identities.find((row) => row.id === stream.identityId) }))
    .filter((row) => row.identity) ?? []
  const reporter = conversation.data?.conversation.streams.find((stream) => stream.nessieSupport)?.nessieSupport ?? null
  const others = (summary?.providers ?? []).filter((item) => item !== provider)
  const alsoOn = others.length
    ? new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' })
      .format(others.map((item) => tComms(`providers.${item}`)))
    : null
  const link = summary?.recordLink ?? null
  // The contact's own read is the fresher one once it is in; the conversation's summary stands in until then.
  const home = contact ? contactHomePath(contact) : summary ? contactHomePath(summary) : ''
  const canAct = contact?.canAct ?? false
  const blocking = contact ? standingEndpoint([contact], manages) : null
  const standing = canAct ? undefined
    : blocking ? t('contact.linkStanding', { endpoint: blocking }) : t('contact.linkStandingAny')
  // When they last wrote is all a network tells us; a customer never gets a presence mark.
  const lastActive = conversation.data ? customerLastActiveAt(conversation.data) : null
  const lastActiveLine = lastActive ? (
    <div className="truncate text-xs text-[color:var(--tx3)]" data-testid="customer-last-active">
      {tComms('reader.lastActive', { time: formatRelativeTime(lastActive, i18n.language) })}
    </div>
  ) : null

  return (
    <section aria-label={t('context.title')} className="grid gap-3">
      <h2 className="text-sm font-semibold text-[color:var(--tx)]">{t('context.title')}</h2>
      <QueryState errorLabel={t('context.unavailable')} loadingLabel={t('context.loading')} query={conversation}>
        {() => !summary ? (
          <div className="grid gap-1">
            <p className="text-sm text-[color:var(--tx2)]">{t('context.unknownSender')}</p>
            {lastActiveLine}
          </div>
        ) : (
          <div className="grid gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <CustomerIdentityTile
                name={summary.label}
                pictureUrl={summary.pictureUrl}
                seed={summary.seed}
                size={36}
              />
              <div className="min-w-0">
                <Link
                  className="block truncate text-sm font-semibold text-[color:var(--tx)] hover:underline"
                  to={home}
                >
                  {summary.label}
                </Link>
                {alsoOn ? (
                  <div className="truncate text-xs text-[color:var(--tx3)]">{t('context.alsoOn', { channels: alsoOn })}</div>
                ) : null}
                {lastActiveLine}
              </div>
            </div>
            <Link
              className="justify-self-start text-sm text-[color:var(--lnk)] hover:underline"
              to={home}
            >
              {t('context.open')}
            </Link>
            {reporter ? <NessieSupportReporterFacts reporter={reporter} /> : null}
            {link ? <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3 text-sm">
              <div className="text-xs font-semibold uppercase text-[color:var(--tx3)]">{t('contact.record')}</div>
              {link?.status === 'ready' ? (
                <div className="grid gap-0.5">
                  <span className="font-medium text-[color:var(--tx)]">{link.record.displayName}</span>
                  <span className="text-xs text-[color:var(--tx3)]">
                    {[link.record.companyLabel, link.record.lifecycle, t(PROVIDER_KEYS[link.key.provider])]
                      .filter(Boolean).join(' · ')}
                  </span>
                </div>
              ) : link ? (
                <span className="text-[color:var(--tx2)]">
                  {link.status === 'restricted' ? t('contact.restricted')
                    : t('contact.unavailable', { provider: t(PROVIDER_KEYS[link.key.provider]) })}
                </span>
              ) : null}
            </div> : null}
            <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3 text-sm">
              <div className="text-xs font-semibold uppercase text-[color:var(--tx3)]">
                {t('assignment.addresses')}
              </div>
              {streamIdentities.map(({ stream, identity }) => identity ? (
                // casey@acme.example → Casey Morgan · Change
                <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5" key={stream.id}>
                  <span className="min-w-0 break-all font-medium text-[color:var(--tx)]">{channelKey(identity)}</span>
                  <span aria-hidden="true" className="text-[color:var(--tx3)]">→</span>
                  <span className="text-[color:var(--tx2)]">
                    {identity.assignment?.status === 'ready' && identity.assignment.label
                      ? identity.assignment.label : identityLinkLabel(t, identity)}
                  </span>
                  <span aria-hidden="true" className="text-[color:var(--tx3)]">·</span>
                  <button className="text-[color:var(--lnk)] hover:underline disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11"
                    disabled={!canAct} onClick={() => open({ assign: identity.id })}
                    title={standing} type="button">
                    {t(identity.assignment ? 'assignment.change' : 'assignment.assign')}
                  </button>
                </p>
              ) : null)}
              {!contact && detail.isPending ? <Skeleton label={t('context.loading')} variant="detail" /> : null}
              {!contact && detail.isError ? <span role="alert">{t('context.unavailable')}</span> : null}
            </div>
            {contact ? (
              <ContactNotices
                contact={contact}
                merges={false}
                onReview={(suggestion) => open(suggestion.kind === 'merge' ? { review: suggestion.id } : { link: '1' })}
              />
            ) : null}
          </div>
        )}
      </QueryState>
      {conversation.data && !conversation.isError && <ConversationSalesStage key={conversationId}
        conversationId={conversationId} streams={conversation.data.conversation.streams} />}
      <ContactDialogs
        contact={contact}
        onAssigned={() => undefined}
        onMerged={(result) => void navigate(`/comms/customers/${encodeURIComponent(result.survivorId)}`)}
      />
    </section>
  )
}
