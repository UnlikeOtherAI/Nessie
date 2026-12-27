import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hasSignatureContent, type MailboxSignatureSettings, type SignatureOverview,
  type UpdateMailboxSignatureSettingsBody } from '@nessie/schemas'

import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { useSignatureValues } from '../../../facades/email-signature/hooks'
import { useTeamMembers } from '../../../facades/users/team-members'
import { useUsers } from '../../../facades/users/hooks'
import { memberDisplayName } from '../../../lib/member-display-name'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { FieldLabel } from '../../primitives/FieldLabel'
import { TabBar } from '../../primitives/TabBar'
import { IdentitySelect, type IdentityOption } from '../../shared/IdentitySelect'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { Switch } from '../../primitives/Switch'
import { SignatureDetailsForm } from './SignatureDetailsForm'
import { SignaturePreview } from './SignaturePreview'
import { COMPANY_SIGNATURE_PATH } from './signature-paths'
import type { SignatureIdentity } from './signature-preview'

/** `signedName` is the name an email carries; `name` also covers a person who has none. */
type SignaturePerson = IdentityOption & { signedName: string }

/** The people a mailbox can sign for: the directory this install actually has. */
export const useSignaturePeople = (enabled = true): SignaturePerson[] => {
  const { t: tSettings } = useTranslation('settings')
  const session = useOptionalAuthSession()
  const isUoaSession = session?.me?.auth.providerType === 'uoa'
  const usersQuery = useUsers(enabled && !isUoaSession)
  const teamMembersQuery = useTeamMembers(enabled && isUoaSession)
  return useMemo(() => {
    const unnamed = tSettings('members.unnamed')
    return isUoaSession
      ? (teamMembersQuery.data ?? []).flatMap((member) => (member.userId
        ? [{ id: member.userId, kind: 'user' as const,
          name: memberDisplayName(member.displayName, member.email) ?? unnamed,
          signedName: member.displayName ?? '' }]
        : []))
      : (usersQuery.data ?? []).map((user) => ({ id: user.id, kind: 'user' as const,
        name: memberDisplayName(user.displayName, user.email) ?? unnamed,
        signedName: user.displayName ?? '' }))
  }, [isUoaSession, tSettings, teamMembersQuery.data, usersQuery.data])
}

/**
 * One mailbox's signature settings, the same section on a connected mailbox's
 * account page, a Gmail account's and a hosted agent mailbox's: the
 * company-signature switch, and — because an agent may answer here with
 * nobody pressing Send — whose name the bottom of those emails carries.
 *
 * The caller owns the storage (the accounts signature endpoint, or the agent
 * mailbox PATCH); this section owns the questions. A switch and a choice save
 * when pressed; the subtitle keeps its Save.
 */
export const MailboxSignatureSection = ({
  address,
  agentName,
  onSave,
  overview,
  saving = false,
  settings,
}: {
  /** The address mail leaves from — the preview's `{EMAIL}`. */
  address: string
  /** The hosted mailbox's agent, or null where any team agent might answer. */
  agentName: string | null
  onSave: (change: UpdateMailboxSignatureSettingsBody) => void
  overview: SignatureOverview | null
  saving?: boolean
  settings: MailboxSignatureSettings
}) => {
  const { t } = useTranslation('emailSignatures')
  const navigate = useOpenRoute()
  const session = useOptionalAuthSession()
  const token = session?.token ?? null
  const template = overview?.template
  const configured = Boolean(template && hasSignatureContent(template))
  const active = configured && settings.enabled
  const people = useSignaturePeople(active)
  const [subtitleDraft, setSubtitleDraft] = useState<string | null>(null)

  const fields = overview?.fields ?? []
  const sourceLabel = settings.source === 'company' ? t('mailbox.followsCompany') : t('mailbox.addressChoice')
  const canReset = settings.source === 'address' && settings.canManage !== false
  const contact = settings.contactUserId
    ? people.find((person) => person.id === settings.contactUserId) ?? null
    : null
  const contactValues = useSignatureValues(
    active && settings.agentIdentity === 'person' ? settings.contactUserId : null,
  )

  const agentIdentity: SignatureIdentity = {
    fullName: agentName ?? t('mailbox.agentFallbackName'),
    email: address,
    values: { POSITION: (subtitleDraft ?? settings.agentSubtitle) || t('mailbox.subtitleDefault') },
  }

  const subtitleValue = subtitleDraft ?? settings.agentSubtitle ?? ''
  const subtitleDirty = subtitleDraft !== null && subtitleDraft !== (settings.agentSubtitle ?? '')

  return (
    <SettingsGroup description={t('mailbox.description')} title={t('mailbox.title')}>
      <SettingsRow
        description={<>
          <span className="block">{sourceLabel}</span>
          {template && !configured ? <span className="block">{t('mailbox.noTemplate')}</span> : null}
          {overview?.canManage || canReset ? <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {overview?.canManage ? (
              <button className="text-[color:var(--lnk)] hover:underline"
                onClick={() => void navigate(COMPANY_SIGNATURE_PATH)} type="button">
                {t('mailbox.editTemplate')}
              </button>
            ) : null}
            {canReset ? (
              <button className="text-[color:var(--lnk)] hover:underline disabled:opacity-50" disabled={saving}
                onClick={() => onSave({ enabled: null })} type="button">
                {t('mailbox.resetToCompany')}
              </button>
            ) : null}
          </span> : null}
        </>}
        title={t('mailbox.use')}
      >
        {configured ? (
          <Switch
            checked={settings.enabled}
            disabled={saving || settings.canManage === false}
            label={t('mailbox.use')}
            onChange={(enabled) => onSave({ enabled })}
          />
        ) : null}
      </SettingsRow>

      {active ? (
        <>
          <SettingsRow
            description={t('mailbox.identityDescription')}
            layout="stacked"
            title={t('mailbox.identityTitle')}
          >
            <div className="grid min-w-0 gap-3">
              <TabBar
                ariaLabel={t('mailbox.identityTitle')}
                items={[
                  { label: t('mailbox.identityPerson'), value: 'person' },
                  { label: t('mailbox.identityAgent'), value: 'agent' },
                ]}
                onChange={(value) => onSave({ agentIdentity: value as 'person' | 'agent' })}
                role="radiogroup"
                value={settings.agentIdentity}
              />

              {settings.agentIdentity === 'person' ? (
                <div className="grid min-w-0 gap-3">
                  <div className="max-w-sm">
                    <IdentitySelect
                      label={t('mailbox.personLabel')}
                      onChange={(value) => onSave({ contactUserId: value?.id ?? null })}
                      options={people}
                      placeholder={t('mailbox.personPlaceholder')}
                      token={token}
                      value={settings.contactUserId ? { id: settings.contactUserId, kind: 'user' } : null}
                    />
                  </div>
                  {contact ? (
                    <div className="grid min-w-0 gap-2">
                      <p className="text-xs text-[color:var(--tx3)]">
                        {t('mailbox.personDetailsHint', { name: contact.name })}
                      </p>
                      <SignatureDetailsForm fields={fields} userId={contact.id} />
                    </div>
                  ) : (
                    <p className="text-sm text-[color:var(--tx3)]">{t('mailbox.personMissing')}</p>
                  )}
                </div>
              ) : (
                <div className="grid min-w-0 max-w-sm gap-1">
                  <FieldLabel htmlFor="signature-agent-subtitle">{t('mailbox.subtitleLabel')}</FieldLabel>
                  <input
                    className="admin-input"
                    id="signature-agent-subtitle"
                    onChange={(event) => setSubtitleDraft(event.target.value)}
                    placeholder={t('mailbox.subtitleDefault')}
                    value={subtitleValue}
                  />
                  <p className="text-xs text-[color:var(--tx3)]">{t('mailbox.subtitleHint')}</p>
                  {subtitleDirty ? (
                    <div>
                      <button
                        className="admin-button admin-button-primary admin-button-compact"
                        disabled={saving}
                        onClick={() => {
                          onSave({ agentSubtitle: subtitleValue.trim() ? subtitleValue.trim() : null })
                          setSubtitleDraft(null)
                        }}
                        type="button"
                      >
                        {t('mailbox.subtitleSave')}
                      </button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </SettingsRow>

          {template ? (
            <SettingsRow layout="stacked" title={t('mailbox.previewTitle')}>
              <SignaturePreview
                bodyMarkdown={template.bodyMarkdown}
                design={template.design}
                images={overview?.images}
                identity={settings.agentIdentity === 'agent' || !contact
                  ? agentIdentity
                  : {
                      fullName: contact.signedName,
                      email: address,
                      values: contactValues.data?.values ?? {},
                    }}
                label={settings.agentIdentity === 'agent'
                  ? t('mailbox.previewAgent')
                  : contact
                    ? t('mailbox.previewPerson', { name: contact.name })
                    : t('mailbox.previewAgent')}
              />
            </SettingsRow>
          ) : null}
        </>
      ) : null}
    </SettingsGroup>
  )
}
