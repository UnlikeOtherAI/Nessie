import type { CommsContactIdentity } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'

import { ContactDialogs } from '../../components/features/comms/contacts/ContactDialogs'
import { ContactNotices } from '../../components/features/comms/contacts/ContactNotices'
import { ContactConversations, ContactHistory } from '../../components/features/comms/contacts/ContactSections'
import {
  contactEndpointCount,
  personPath,
  sectionSearch,
  standingEndpoint,
  survivorPath,
} from '../../components/features/comms/contacts/contact-presentation'
import { CreatePersonDialog } from '../../components/features/comms/contacts/CreatePersonDialog'
import { NotInCrmNotice } from '../../components/features/comms/contacts/NotInCrmNotice'
import { IdentityRow } from '../../components/features/comms/contacts/IdentityRow'
import { REVIEW_CHOOSE } from '../../components/features/comms/contacts/merge-review'
import { CustomerIdentityTile } from '../../components/features/comms/CustomerIdentityTile'
import { ContactLanguagePolicySection } from '../../components/features/comms/contacts/ContactLanguagePolicySection'
import { Notice } from '../../components/primitives/Notice'
import { TabBar } from '../../components/primitives/TabBar'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { PageBody, Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { RowList } from '../../components/shared/RowList'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import {
  useContact,
  useManagesEndpoint,
  useSplitIdentity,
} from '../../facades/comms-contacts/hooks'
import { useCommsTeams } from '../../facades/comms/teams'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useRedirect } from '../../navigation/redirect'
import { useTabParam } from '../../navigation/useTabParam'

const SECTIONS = ['conversations', 'history'] as const

/**
 * One contact not in the CRM yet (docs/plans/2026-10-16-clients-people-list.md
 * §3): who they are across channels, the way into the CRM, what may be wrong
 * about them — the notices — their identities, languages, conversations and
 * history. A merged contact's address becomes its survivor's, and a contact
 * linked to a person becomes that person's page.
 */
export const CommsContactDetailPage = () => {
  const { t } = useTranslation('commsCrm')
  const { t: commsT } = useTranslation('comms')
  const { contactId = '' } = useParams()
  const location = useLocation()
  const redirect = useRedirect()
  const [params, setParams] = useSearchParams()
  const single = useNavigationLayout() === 'single'
  const detail = useContact(contactId)
  const { teams } = useCommsTeams()
  const manages = useManagesEndpoint()
  const split = useSplitIdentity(contactId)
  const [section, setSection] = useTabParam('section', SECTIONS, 'conversations')
  const [moving, setMoving] = useState<CommsContactIdentity | null>(null)
  const [failure, setFailure] = useState('')
  const contact = detail.data?.status === 'ready' ? detail.data.contact : null
  const survivorId = detail.data?.status === 'merged' ? detail.data.survivorId : null
  const person = contact ? personPath(contact) : null
  const mergedFrom = (location.state as { mergedFrom?: string } | null)?.mergedFrom

  useEffect(() => {
    if (survivorId) redirect(survivorPath(survivorId, location.search), { state: { mergedFrom: contactId } })
  }, [contactId, location.search, redirect, survivorId])
  // Linked to a person, the contact is seen on the person's page.
  useEffect(() => {
    if (person) redirect(`${person}${sectionSearch(location.search)}`)
  }, [location.search, person, redirect])

  const open = (values: Record<string, string>) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    for (const [key, value] of Object.entries(values)) next.set(key, value)
    return next
  }, { replace: true, state: location.state })

  const blocking = contact ? standingEndpoint([contact], manages) : null
  const standing = !contact || contact.canAct ? undefined
    : blocking ? t('contact.standing', { endpoint: blocking }) : t('contact.standingAny')
  const linkStanding = !contact || contact.canAct ? undefined
    : blocking ? t('contact.linkStanding', { endpoint: blocking }) : t('contact.linkStandingAny')
  const teamName = teams.length > 1 ? teams.find((team) => team.id === contact?.teamId)?.name : undefined
  const channels = contact ? contactEndpointCount(contact.channels) : 0
  // A phone's header row is the name's; the face stays on wider layouts.
  const face = contact && !single
    ? <CustomerIdentityTile name={contact.label} pictureUrl={contact.pictureUrl} seed={contact.seed} size={36} />
    : undefined

  const moveOut = async () => {
    if (!moving) return
    setFailure('')
    try {
      await split.mutateAsync(moving.id)
      setMoving(null)
    } catch {
      setMoving(null)
      setFailure(t('contact.moveFailed'))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={face} title={contact?.label ?? t('contact.title')} />
      <PageBody>
        <QueryState loadingVariant="detail" errorLabel={t('contact.loadFailed')} loadingLabel={t('contact.loading')} query={detail}>
          {() => contact && !person ? (
            <>
              <p className="text-sm text-[color:var(--tx2)]">
                {[t('contact.reached', { count: channels }), teamName].filter(Boolean).join(' · ')}
              </p>
              <NotInCrmNotice
                contact={contact}
                linkStanding={linkStanding}
                onCreate={() => open({ create: 'person' })}
                onLink={() => open({ link: '1' })}
                onRetry={() => void detail.refetch()}
              />
              {mergedFrom || failure ? (
                <div className="grid gap-2">
                  {mergedFrom ? <Notice tone="neutral">{t('contact.mergedFrom')}</Notice> : null}
                  {failure ? <Notice role="alert" tone="danger">{failure}</Notice> : null}
                </div>
              ) : null}
              <ContactNotices
                contact={contact}
                onReview={(suggestion) => open(suggestion.kind === 'merge' ? { review: suggestion.id } : { link: '1' })}
              />
              <Section
                actions={(
                  <button className="admin-button admin-button-secondary admin-button-compact"
                    disabled={!contact.canAct} onClick={() => open({ review: REVIEW_CHOOSE })} title={standing}
                    type="button">
                    {t('contact.mergeInto')}
                  </button>
                )}
                title={t('contact.identities')}
              >
                <RowList label={t('contact.identities')}>
                  {contact.identities.map((identity) => (
                    <IdentityRow
                      contactId={contact.id}
                      identity={identity}
                      teamId={contact.teamId}
                      key={identity.id}
                      linkStanding={linkStanding}
                      onAssign={() => open({ assign: identity.id })}
                      onMoveOut={setMoving}
                      only={contact.identities.length === 1}
                      revision={contact.revision}
                      standing={standing}
                    />
                  ))}
                </RowList>
              </Section>
              <Section title={commsT('translation.clientCommunication')}>
                <ContactLanguagePolicySection contact={contact} standing={standing} />
              </Section>
              <section className="grid gap-3">
                <TabBar
                  ariaLabel={t('contact.sections.label')}
                  idPrefix="contact-section"
                  items={SECTIONS.map((value) => ({ label: t(`contact.sections.${value}`), value }))}
                  onChange={setSection}
                  role="tablist"
                  value={section}
                />
                <div
                  aria-labelledby={`contact-section-tab-${section}`}
                  id={`contact-section-tabpanel-${section}`}
                  role="tabpanel"
                >
                  {section === 'history' ? <ContactHistory contact={contact} /> : <ContactConversations contactId={contact.id} />}
                </div>
              </section>
            </>
          ) : null}
        </QueryState>
      </PageBody>
      {contact && params.get('create') === 'person' ? (
        <CreatePersonDialog
          contact={{ contactId: contact.id, label: contact.label, teamId: contact.teamId }}
          onClose={() => setParams((previous) => {
            const next = new URLSearchParams(previous)
            next.delete('create')
            return next
          }, { replace: true })}
        />
      ) : null}
      <ContactDialogs
        contact={contact}
        onAssigned={(nextId) => {
          if (nextId !== contactId) redirect(survivorPath(nextId, ''))
        }}
        onMerged={(result) => {
          if (result.survivorId !== contactId) redirect(survivorPath(result.survivorId, ''))
        }}
      />
      <ConfirmDialog
        body={moving ? t('contact.moveBody', { key: moving.senderLabel ?? moving.senderKey }) : undefined}
        cancelLabel={t('merge.cancel')}
        confirmLabel={t('contact.moveConfirm')}
        onCancel={() => setMoving(null)}
        onConfirm={() => void moveOut()}
        open={moving !== null}
        pending={split.isPending}
        title={t('contact.moveTitle')}
      />
    </div>
  )
}

export default CommsContactDetailPage
