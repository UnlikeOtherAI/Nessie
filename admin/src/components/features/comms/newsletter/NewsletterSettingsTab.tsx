import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NEWSLETTER_LIMITS, type NewsletterAgent, type NewsletterSettings } from '@nessie/schemas'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import {
  useNewsletterAgents,
  useNewsletterSenders,
  useNewsletterSettings,
  useSetNewsletterListAgent,
  useUpdateNewsletterSettings,
} from '../../../../facades/comms-newsletter/hooks'
import { agentSelectionLabel } from '../../../shared/AgentVisibilityPill'
import { Dialog } from '../../../shared/Dialog'
import { FormActions, FormError } from '../../../shared/FormActions'
import { Textarea } from '../../../shared/FormControls'
import { QueryState } from '../../../shared/QueryState'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../shared/SettingsRows'
import { KnowledgeDocumentPicker } from '../../knowledge/KnowledgeDocumentPicker'
import { BrandSettings } from './designs/BrandSettings'
import { useNewsletterRefusal } from './newsletter-errors'
import { picturesFolderLabel } from './newsletter-format'
import { EMAIL_ADDRESSES_PATH } from './newsletter-model'
import { SavedSelect } from './SavedFields'
import { SubscriberAlertSettings } from './SubscriberAlertSettings'
import { ChallengeSettings } from './signup/ChallengeSettings'

const NONE = ''

const agentOptions = (agents: readonly NewsletterAgent[]) => agents.map((agent) => (
  <option key={agent.id} value={agent.id}>{agentSelectionLabel(agent.name, agent.visibility)}</option>
))

/**
 * The postal address every footer carries. It is written when the person
 * leaves the field, and says so, because nothing else on the page would.
 */
const PostalAddress = ({ stored }: { stored: string }) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateNewsletterSettings()
  const [draft, setDraft] = useState(stored)
  const [base, setBase] = useState(stored)
  const [state, setState] = useState<{ error: string } | 'saved' | null>(null)
  // The stored address moved under the field: show it, unless it is being typed over.
  if (base !== stored) {
    setBase(stored)
    if (draft === base) setDraft(stored)
  }
  const save = () => {
    const next = draft.trim()
    if (next === stored) return
    setState(null)
    update.mutateAsync({ postalAddress: next })
      .then(() => { setDraft(next); setState('saved') })
      .catch((failure: unknown) => setState({ error: refusal(failure, t('errors.notSaved')) }))
  }
  return (
    <div className="grid w-full gap-1.5">
      <Textarea
        aria-label={t('settings.sending.address')}
        maxLength={NEWSLETTER_LIMITS.postalAddressCharacters}
        onBlur={save}
        onChange={(event) => { setDraft(event.target.value); setState(null) }}
        rows={3}
        value={draft}
      />
      {state === 'saved' ? <p className="text-xs text-[color:var(--tx3)]" role="status">{t('settings.saved')}</p> : null}
      {state && state !== 'saved' ? (
        <p className="text-xs text-[color:var(--danger-text)]" role="alert">{state.error}</p>
      ) : null}
    </div>
  )
}

/**
 * Choose the pictures folder: a space of Documents, then a folder in it —
 * the picker task sets use for their output folder. Pictures are files in a
 * folder, so a space on its own is not a choice.
 */
const PicturesFolderDialog = ({ current, onClose }: {
  current: NewsletterSettings['picturesFolder']
  onClose: () => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateNewsletterSettings()
  const [choice, setChoice] = useState<{ pageId: string | null; spaceId: string }>(
    { pageId: current?.pageId ?? null, spaceId: current?.spaceId ?? '' },
  )
  const [error, setError] = useState('')
  const save = () => {
    if (!choice.pageId) return
    setError('')
    update.mutateAsync({ picturesFolder: { pageId: choice.pageId, spaceId: choice.spaceId } })
      .then(onClose)
      .catch((failure: unknown) => setError(refusal(failure, t('errors.notSaved'))))
  }
  return (
    <Dialog description={t('settings.pictures.dialogLead')} dismissDisabled={update.isPending} onClose={onClose} open
      title={t('settings.pictures.dialogTitle')}>
      <div className="grid gap-4 pt-3">
        <KnowledgeDocumentPicker
          label={t('settings.pictures.dialogTitle')}
          mode="folder"
          onSelect={({ page, spaceId }) => setChoice({ pageId: page?.id ?? null, spaceId })}
          selectedId={choice.pageId ?? undefined}
          selectedSpaceId={choice.spaceId || undefined}
        />
        {choice.spaceId && !choice.pageId ? (
          <p className="text-sm text-[color:var(--tx2)]">{t('settings.pictures.needsFolder')}</p>
        ) : null}
        <FormError>{error}</FormError>
        <FormActions>
          <button className="admin-button admin-button-secondary" disabled={update.isPending} onClick={onClose} type="button">
            {t('actions.cancel')}
          </button>
          <button className="admin-button admin-button-primary" disabled={!choice.pageId || update.isPending} onClick={save}
            type="button">
            {t('settings.pictures.use')}
          </button>
        </FormActions>
      </div>
    </Dialog>
  )
}

/**
 * The few things that are not one campaign's: who follows up, where pictures
 * are kept, and what the footer says. Each saves as it changes.
 */
export const NewsletterSettingsTab = () => {
  const { t } = useTranslation('commsNewsletter')
  const settings = useNewsletterSettings()
  const agents = useNewsletterAgents()
  const lists = useContactLists()
  const senders = useNewsletterSenders()
  const update = useUpdateNewsletterSettings()
  const setListAgent = useSetNewsletterListAgent()
  const [choosingFolder, setChoosingFolder] = useState(false)
  const support = {
    isError: settings.isError || agents.isError || lists.isError,
    isLoading: settings.isLoading || agents.isLoading || lists.isLoading,
    refetch: () => Promise.all([settings.refetch(), agents.refetch(), lists.refetch()]),
  }
  return (
    <QueryState errorLabel={t('settings.loadFailed')} loadingVariant="detail"
      loadingLabel={t('settings.loading')} query={support}>
      {() => {
        const stored = settings.data
        if (!stored) return null
        const offered = agents.data ?? []
        const defaultAgent = offered.find((agent) => agent.id === stored.followUp.defaultAgentId)
        return (
          <div className="grid gap-6">
            <SubscriberAlertSettings />
            <SettingsGroup description={t('settings.followUp.help')} title={t('settings.followUp.title')}>
              <SettingsRow description={t('settings.followUp.defaultHelp')} title={t('settings.followUp.default')}>
                <SavedSelect label={t('settings.followUp.default')} onSave={(value) => update.mutateAsync({ defaultAgentId: value || null })}
                  size="compact" value={stored.followUp.defaultAgentId ?? NONE}>
                  <option value={NONE}>{t('settings.followUp.nobody')}</option>
                  {agentOptions(offered)}
                </SavedSelect>
              </SettingsRow>
              {(lists.data ?? []).map((list) => (
                <SettingsRow description={t('table.people', { count: list.count })} key={list.id} title={list.name}>
                  <SavedSelect
                    label={t('settings.followUp.forList', { name: list.name })}
                    onSave={(value) => setListAgent.mutateAsync({ agentId: value || null, listId: list.id })}
                    size="compact"
                    value={stored.followUp.byList[list.id] ?? NONE}
                  >
                    <option value={NONE}>
                      {defaultAgent ? t('settings.followUp.sameAsDefault', { name: defaultAgent.name }) : t('settings.followUp.nobody')}
                    </option>
                    {agentOptions(offered)}
                  </SavedSelect>
                </SettingsRow>
              ))}
            </SettingsGroup>
            <BrandSettings brand={stored.brand} picturesFolder={stored.picturesFolder} />
            <SettingsGroup description={t('settings.pictures.help')} title={t('settings.pictures.title')}>
              <SettingsRow description={stored.picturesFolder
                ? picturesFolderLabel(stored.picturesFolder) : t('settings.pictures.none')}
                layout="compact-action" title={t('settings.pictures.folder')}>
                <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setChoosingFolder(true)}
                  type="button">
                  {stored.picturesFolder ? t('settings.pictures.change') : t('settings.pictures.choose')}
                </button>
              </SettingsRow>
            </SettingsGroup>
            <SettingsGroup description={t('settings.challenge.help')} title={t('settings.challenge.title')}>
              <SettingsRow layout="stacked" title={t('settings.challenge.row')}>
                <ChallengeSettings stored={stored.challenge} />
              </SettingsRow>
            </SettingsGroup>
            <SettingsGroup description={t('settings.sending.help')} title={t('settings.sending.title')}>
              <SettingsLinkRow
                description={senders.data === undefined ? undefined
                  : senders.data.length > 0 ? senders.data.map((sender) => sender.address).join(' · ')
                    : t('settings.sending.noAddresses')}
                title={t('settings.sending.from')}
                to={EMAIL_ADDRESSES_PATH}
              />
              <SettingsRow description={t('settings.sending.addressHelp')} layout="stacked" title={t('settings.sending.address')}>
                <PostalAddress stored={stored.postalAddress} />
              </SettingsRow>
            </SettingsGroup>
            {choosingFolder ? (
              <PicturesFolderDialog current={stored.picturesFolder} onClose={() => setChoosingFolder(false)} />
            ) : null}
          </div>
        )
      }}
    </QueryState>
  )
}
