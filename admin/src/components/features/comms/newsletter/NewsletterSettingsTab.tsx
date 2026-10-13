import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { agentSelectionLabel } from '../../../shared/AgentVisibilityPill'
import { Dialog } from '../../../shared/Dialog'
import { FormActions } from '../../../shared/FormActions'
import { Input, Select } from '../../../shared/FormControls'
import { SettingsGroup, SettingsLinkRow, SettingsRow } from '../../../shared/SettingsRows'
import { ChoiceGroup } from '../../../shared/ChoiceGroup'
import { formatCount } from './newsletter-format'
import type { ContactList, FollowUpAgent, NewsletterSettings, PicturesFolder } from './newsletter-model'

const NONE = ''

/** One agent dropdown: nobody, or each agent the person may choose, with its visibility named. */
const AgentSelect = ({ agents, inheritLabel, label, onChange, value }: {
  agents: readonly FollowUpAgent[]
  /** What an empty choice means here: "Nobody", or "Same as every newsletter". */
  inheritLabel: string
  label: string
  onChange: (agentId: string | null) => void
  value: string | null
}) => (
  <Select aria-label={label} onChange={(event) => onChange(event.target.value || null)} size="compact" value={value ?? NONE}>
    <option value={NONE}>{inheritLabel}</option>
    {agents.map((agent) => (
      <option key={agent.id} value={agent.id}>{agentSelectionLabel(agent.name, agent.visibility)}</option>
    ))}
  </Select>
)

/**
 * The few things that are not one campaign's: who follows up, where pictures
 * are kept, and what the footer says. Each saves as it changes.
 */
export const NewsletterSettingsTab = ({
  agents, folders, lists, onChangeAddress, onChangeFolder, onChangeFollowUp, settings,
}: {
  agents: readonly FollowUpAgent[]
  folders: readonly PicturesFolder[]
  lists: readonly ContactList[]
  onChangeAddress: (address: string) => void
  onChangeFolder: (folder: PicturesFolder | null) => void
  onChangeFollowUp: (scope: { listId: string | null }, agentId: string | null) => void
  settings: NewsletterSettings
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const [choosingFolder, setChoosingFolder] = useState(false)
  const [folderDraft, setFolderDraft] = useState(settings.picturesFolder?.id ?? '')
  const [address, setAddress] = useState(settings.postalAddress)
  const defaultAgent = agents.find((agent) => agent.id === settings.followUp.defaultAgentId)
  return (
    <div className="grid gap-6">
      <SettingsGroup description={t('settings.followUp.help')} title={t('settings.followUp.title')}>
        <SettingsRow description={t('settings.followUp.defaultHelp')} title={t('settings.followUp.default')}>
          <AgentSelect agents={agents} inheritLabel={t('settings.followUp.nobody')} label={t('settings.followUp.default')}
            onChange={(agentId) => onChangeFollowUp({ listId: null }, agentId)}
            value={settings.followUp.defaultAgentId} />
        </SettingsRow>
        {lists.map((list) => (
          <SettingsRow description={t('table.people', { count: list.count })} key={list.id} title={list.name}>
            <AgentSelect
              agents={agents}
              inheritLabel={defaultAgent ? t('settings.followUp.sameAsDefault', { name: defaultAgent.name }) : t('settings.followUp.nobody')}
              label={t('settings.followUp.forList', { name: list.name })}
              onChange={(agentId) => onChangeFollowUp({ listId: list.id }, agentId)}
              value={settings.followUp.byList[list.id] ?? null}
            />
          </SettingsRow>
        ))}
      </SettingsGroup>
      <SettingsGroup description={t('settings.pictures.help')} title={t('settings.pictures.title')}>
        <SettingsRow description={settings.picturesFolder ? settings.picturesFolder.path : t('settings.pictures.none')}
          layout="compact-action" title={t('settings.pictures.folder')}>
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setChoosingFolder(true)} type="button">
            {settings.picturesFolder ? t('settings.pictures.change') : t('settings.pictures.choose')}
          </button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup description={t('settings.sending.help')} title={t('settings.sending.title')}>
        <SettingsLinkRow
          description={settings.senders.map((sender) => sender.email).join(' · ')}
          title={t('settings.sending.from')}
          to="/admin/email-addresses"
        />
        <SettingsRow description={t('settings.sending.addressHelp')} layout="stacked" title={t('settings.sending.address')}>
          <Input
            aria-label={t('settings.sending.address')}
            onBlur={() => { if (address.trim() !== settings.postalAddress) onChangeAddress(address.trim()) }}
            onChange={(event) => setAddress(event.target.value)}
            value={address}
          />
        </SettingsRow>
      </SettingsGroup>
      <Dialog onClose={() => setChoosingFolder(false)} open={choosingFolder} title={t('settings.pictures.dialogTitle')}>
        <div className="grid gap-4 pt-3">
          <p className="text-sm text-[color:var(--tx2)]">{t('settings.pictures.dialogLead')}</p>
          <ChoiceGroup
            label={t('settings.pictures.folder')}
            labelHidden
            onChange={setFolderDraft}
            options={folders.map((folder) => ({ description: folder.path, label: folder.name, value: folder.id }))}
            value={folderDraft}
            variant="card"
          />
          <FormActions>
            <button className="admin-button admin-button-secondary" onClick={() => setChoosingFolder(false)} type="button">
              {t('actions.cancel')}
            </button>
            <button
              className="admin-button admin-button-primary"
              disabled={!folderDraft}
              onClick={() => {
                onChangeFolder(folders.find((folder) => folder.id === folderDraft) ?? null)
                setChoosingFolder(false)
              }}
              type="button"
            >
              {t('settings.pictures.use')}
            </button>
          </FormActions>
        </div>
      </Dialog>
      <p className="text-xs text-[color:var(--tx3)]">{t('settings.listsHint', { count: formatCount(lists.length, i18n.language) })}</p>
    </div>
  )
}
