import type { CommsContactIdentity } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'

import { ContactDialogs } from '../../components/features/comms/contacts/ContactDialogs'
import { ContactNotices } from '../../components/features/comms/contacts/ContactNotices'
import {
  ContactConversations,
  ContactHistory,
  ContactRecordSection,
} from '../../components/features/comms/contacts/ContactSections'
import {
  contactEndpointCount,
  standingEndpoint,
  survivorPath,
} from '../../components/features/comms/contacts/contact-presentation'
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
  useUnlinkContactRecord,
} from '../../facades/comms-contacts/hooks'
import { useCommsTeams } from '../../facades/comms/teams'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useRedirect } from '../../navigation/redirect'
import { useTabParam } from '../../navigation/useTabParam'

const SECTIONS = ['conversations', 'history'] as const

/**
 * One contact (docs/plans/2026-09-28-comms/contact-identities/surfaces.md §3):
 * who they are across channels, what may be wrong about that — the notices —
 * their identities, their CRM record, and their conversations and history.
 * A merged contact's address becomes its survivor's.
 */
export const CommsContactDetailPage = () => {
  const { t } = useTranslation('commsCrm')
  const { t: commsT } = useTranslation('comms')
  const { contactId = '' } = useParams()
  const location = useLocation()
  const redirect = useRedirect()
  const [, setParams] = useSearchParams()
  const single = useNavigationLayout() === 'single'
  const detail = useContact(contactId)
  const { teams } = useCommsTeams()
  const manages = useManagesEndpoint()
  const split = useSplitIdentity(contactId)
  const unlink = useUnlinkContactRecord(contactId)
  const [section, setSection] = useTabParam('section', SECTIONS, 'conversations')
  const [moving, setMoving] = useState<CommsContactIdentity | null>(null)
  const [unlinking, setUnlinking] = useState(false)
  const [failure, setFailure] = useState('')
  const contact = detail.data?.status === 'ready' ? detail.data.contact : null
  const survivorId = detail.data?.status === 'merged' ? detail.data.survivorId : null
  const mergedFrom = (location.state as { mergedFrom?: string } | null)?.mergedFrom

  useEffect(() => {
    if (survivorId) redirect(survivorPath(survivorId, location.search), { state: { mergedFrom: contactId } })
  }, [contactId, location.search, redirect, survivorId])

  const open = (values: Record<string, string>) => setParams((previous) => {
    const next = new URLSearchParams(previous)
    for (const [key, value] of Object.entries(values)) next.set(key, value)
    return next
  }, { replace: true, state: location.state })

  const blocking = contact ? standingEndpoint([contact], manages) : null
  const standing = !contact || contact.canAct ? undefined
    : blocking ? t('contact.standing', { endpoint: blocking }) : t('contact.standingAny')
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

  const unlinkRecord = async () => {
    setFailure('')
    try {
      await unlink.mutateAsync()
      setUnlinking(false)
    } catch {
      setUnlinking(false)
      setFailure(t('contact.unlinkFailed'))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        leading={face}
        subtitleContent={contact ? (
          <span className="text-xs text-[color:var(--tx3)]">
            {[t('contact.reached', { count: channels }), teamName].filter(Boolean).join(' · ')}
          </span>
        ) : undefined}
        title={contact?.label ?? t('contact.title')}
      />
      <PageBody>
        <QueryState errorLabel={t('contact.loadFailed')} loadingLabel={t('contact.loading')} query={detail}>
          {() => contact ? (
            <>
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
                      identity={identity}
                      key={identity.id}
                      onMoveOut={setMoving}
                      only={contact.identities.length === 1}
                      standing={standing}
                    />
                  ))}
                </RowList>
              </Section>
              <Section title={t('contact.record')}>
                <ContactRecordSection
                  contact={contact}
                  onChange={() => open({ link: '1' })}
                  onRetry={() => void detail.refetch()}
                  onUnlink={() => setUnlinking(true)}
                  standing={standing}
                />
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
      <ContactDialogs
        contact={contact}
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
      <ConfirmDialog
        body={contact?.recordLink?.status === 'ready'
          ? t('contact.unlinkBody', { name: contact.recordLink.record.displayName }) : undefined}
        cancelLabel={t('merge.cancel')}
        confirmLabel={t('contact.unlink')}
        destructive
        onCancel={() => setUnlinking(false)}
        onConfirm={() => void unlinkRecord()}
        open={unlinking}
        pending={unlink.isPending}
        title={t('contact.unlinkTitle')}
      />
    </div>
  )
}

export default CommsContactDetailPage
