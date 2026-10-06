import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { AgentModelOption } from '../../../../lib/api-client'
import { Pill, type PillTone } from '../../../primitives/Pill'
import { Switch } from '../../../primitives/Switch'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import {
  HelpButton, HelpRail, HelpRailGuideLink, HelpRailLayout, HelpRailSection, HelpRailTerms, useHelpRail,
} from '../../../shared/HelpRail'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { ModelCombobox } from '../../agents/designer/ModelCombobox'
import { PageIcon } from './ModelsHome'
import { MODELS_GUIDE_HREF } from './ModelsHelpRail'

export type ProfileStatus = 'approved' | 'deprecated' | 'waiting'

/** One model profile: a model named for one kind of work, with a note on when to use it. */
export type ProfileRow = {
  dataHandling: string
  displayName: string
  enabled: boolean
  guidance: string
  id: string
  intendedUses: string
  latencyExpectation: string
  limitations: string
  model: string
  /** An older profile that runs several models in turn; its model is not changed here. */
  multiStage: boolean
  name: string
  provider: string
  providerDisplayName: string
  status: ProfileStatus
}

/** A model the editor may choose: switched on at the organisation. */
export type ProfileModelOption = {
  displayName: string
  model: string
  provider: string
  providerDisplayName: string
}

export type ProfileEdit = Omit<ProfileRow, 'displayName' | 'id' | 'multiStage' | 'providerDisplayName' | 'status'>

/** The five starting points offered while fewer than five profiles exist, as `aiModels` keys. */
export const PROFILE_STARTERS = ['discovery', 'planning', 'production', 'visual', 'review'] as const

export type ModelProfilesScreenProps = {
  /** Opens the editor to start: a new profile, or one row's id. */
  initialEditor?: { kind: 'new' } | { kind: 'profile'; id: string }
  initialHelpOpen?: boolean
  models: ProfileModelOption[]
  /** What the last save or approval said. */
  notice?: ReactNode
  onApprove: (id: string) => void
  onBack: () => void
  /** Resolves once the save landed, so the editor closes; a refusal keeps it open with the notice. */
  onSave: (draft: ProfileEdit, id?: string) => Promise<boolean>
  profiles: ProfileRow[]
  saving?: boolean
}

type Editor = { draft: ProfileEdit; id?: string; multiStage: boolean }

const emptyDraft = (starter?: { guidance: string; name: string }): ProfileEdit => ({
  dataHandling: '', enabled: true, guidance: starter?.guidance ?? '', intendedUses: '', latencyExpectation: '',
  limitations: '', model: '', name: starter?.name ?? '', provider: '',
})

const draftOf = (row: ProfileRow): ProfileEdit => ({
  dataHandling: row.dataHandling, enabled: row.enabled, guidance: row.guidance, intendedUses: row.intendedUses,
  latencyExpectation: row.latencyExpectation, limitations: row.limitations, model: row.model, name: row.name,
  provider: row.provider,
})

const asOption = (option: ProfileModelOption): AgentModelOption => ({ ...option, source: 'ledger' })

const ProfilesHelpRail = ({ onClose }: { onClose: () => void }) => {
  const { t } = useTranslation('aiModels')
  return (
    <HelpRail id="profiles-help-heading" onClose={onClose}>
      <HelpRailSection title={t('help.profiles.what')}>{t('help.profiles.whatText')}</HelpRailSection>
      <HelpRailSection title={t('help.profiles.whoDecides')}>{t('help.profiles.whoDecidesText')}</HelpRailSection>
      <HelpRailSection title={t('help.profiles.words')}>
        <HelpRailTerms
          terms={[
            { meaning: t('help.profiles.offeredMeaning'), term: t('help.profiles.offered') },
            { meaning: t('help.profiles.waitingMeaning'), term: t('help.profiles.waiting') },
            { meaning: t('help.profiles.hiddenMeaning'), term: t('help.profiles.hidden') },
            { meaning: t('help.profiles.retiredMeaning'), term: t('help.profiles.retired') },
          ]}
        />
      </HelpRailSection>
      <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
    </HelpRail>
  )
}

/** The pill a row wears: offered, needs approval, hidden, or retired. */
const statusOf = (row: ProfileRow): { key: string; tone: PillTone } => {
  if (row.status === 'waiting') return { key: 'profiles.status.waiting', tone: 'warning' }
  if (row.status === 'deprecated') return { key: 'profiles.status.retired', tone: 'muted' }
  return row.enabled ? { key: 'profiles.status.offered', tone: 'success' } : { key: 'profiles.status.hidden', tone: 'muted' }
}

/**
 * Admin › AI models › Model profiles: the organisation's named models for
 * kinds of work. One table, a New profile action, and the five suggested
 * starting points while there is room for them. A row opens its editor.
 */
export const ModelProfilesScreen = ({
  initialEditor, initialHelpOpen, models, notice, onApprove, onBack, onSave, profiles, saving = false,
}: ModelProfilesScreenProps) => {
  const { t } = useTranslation('aiModels')
  const { t: commonT } = useTranslation('common')
  const help = useHelpRail('admin-models-profiles', initialHelpOpen)
  const [editor, setEditor] = useState<Editor | null>(() => {
    if (!initialEditor) return null
    if (initialEditor.kind === 'new') return { draft: emptyDraft(), multiStage: false }
    const row = profiles.find((profile) => profile.id === initialEditor.id)
    return row ? { draft: draftOf(row), id: row.id, multiStage: row.multiStage } : null
  })
  const update = (next: Partial<ProfileEdit>) =>
    setEditor((current) => current ? { ...current, draft: { ...current.draft, ...next } } : current)

  const actions: PageHeaderAction[] = [
    {
      icon: 'plus', id: 'new', label: t('profiles.new'), primary: true, priority: 100,
      onSelect: () => setEditor({ draft: emptyDraft(), multiStage: false }),
    },
  ]
  const starters = profiles.length < 5
    ? PROFILE_STARTERS
      .map((key) => ({ guidance: t(`profiles.starters.${key}Guidance`), name: t(`profiles.starters.${key}`) }))
      .filter((starter) => !profiles.some((profile) => profile.name === starter.name))
    : []

  const status = (row: ProfileRow) => {
    const pill = statusOf(row)
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Pill radius="chip" tone={pill.tone} uppercase={false}>{t(pill.key)}</Pill>
        {row.status === 'waiting' ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={saving}
            onClick={(event) => {
              event.stopPropagation()
              onApprove(row.id)
            }}
            type="button"
          >
            {t('profiles.approve')}
          </button>
        ) : null}
      </div>
    )
  }

  const columns: DataTableColumn<ProfileRow>[] = [
    {
      header: t('profiles.table.profile'),
      key: 'name',
      render: (row) => (
        <div className="min-w-0">
          <div className="break-words text-sm font-medium text-[color:var(--tx)]">{row.name}</div>
          <div className="mt-0.5 line-clamp-2 text-xs text-[color:var(--tx3)]">{row.guidance || t('profiles.noNote')}</div>
          {/* On a phone the two folded columns read here, under the note. */}
          <div className="mt-1 grid gap-2 sm:hidden">
            <div className="text-xs text-[color:var(--tx3)]">{row.displayName} · {row.providerDisplayName}</div>
            {status(row)}
          </div>
        </div>
      ),
    },
    {
      header: t('profiles.table.model'),
      key: 'model',
      render: (row) => (
        <div className="min-w-0">
          <div className="truncate text-sm text-[color:var(--tx2)]">{row.displayName}</div>
          <div className="truncate text-xs text-[color:var(--tx3)]">{row.providerDisplayName}</div>
        </div>
      ),
      secondary: true,
      width: '11rem',
    },
    {
      header: t('profiles.table.status'),
      key: 'status',
      render: status,
      secondary: true,
      width: '13rem',
    },
  ]

  const options = models.map(asOption)
  const selected = editor && editor.draft.model
    ? options.find((option) => option.provider === editor.draft.provider && option.model === editor.draft.model)
      ?? asOption({
        displayName: editor.draft.model, model: editor.draft.model, provider: editor.draft.provider,
        providerDisplayName: editor.draft.provider,
      })
    : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel={t('profiles.back')}
        flowOwnsBack
        leading={<PageIcon name="bookmark" />}
        onBack={onBack}
        title={t('profiles.title')}
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <div className="mb-6 grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">{t('profiles.intro')}</p>
          <div className="flex items-center justify-end gap-3">
            {help.open ? null : <HelpButton onClick={() => help.setOpen(true)} />}
          </div>
        </div>
        <HelpRailLayout
          onClose={() => help.setOpen(false)}
          open={help.open}
          rail={<ProfilesHelpRail onClose={() => help.setOpen(false)} />}
          wide={help.wide}
        >
          {notice}
          {starters.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
              <span>{t(profiles.length === 0 ? 'profiles.startFirst' : 'profiles.startMore')}</span>
              {starters.map((starter) => (
                <button
                  className="admin-button admin-button-secondary admin-button-compact"
                  key={starter.name}
                  onClick={() => setEditor({ draft: emptyDraft(starter), multiStage: false })}
                  type="button"
                >
                  {starter.name}
                </button>
              ))}
            </div>
          ) : null}
          <DataTable
            columns={columns}
            empty={
              <p className="rounded-xl border border-[color:var(--sep)] px-4 py-12 text-center text-sm text-[color:var(--tx3)]">
                {t('profiles.empty')}
              </p>
            }
            expandable={false}
            label={t('profiles.table.label')}
            layout="fixed"
            onRowClick={(row) => setEditor({ draft: draftOf(row), id: row.id, multiStage: row.multiStage })}
            rowActionLabel={(row) => t('profiles.edit', { name: row.name })}
            rowKey={(row) => row.id}
            rows={profiles}
          />
        </HelpRailLayout>
      </div>

      <Dialog
        onClose={() => setEditor(null)}
        open={editor !== null}
        size="lg"
        title={t(editor?.id ? 'profiles.editor.editTitle' : 'profiles.editor.newTitle')}
      >
        {editor ? (
          <form
            className="grid gap-4 p-4"
            onSubmit={(event) => {
              event.preventDefault()
              void onSave(editor.draft, editor.id).then((saved) => {
                if (saved) setEditor(null)
              })
            }}
          >
            <FormField label={t('profiles.editor.name')} required>
              <Input maxLength={100} onChange={(event) => update({ name: event.target.value })} required
                value={editor.draft.name} />
            </FormField>
            <FormField
              help={editor.multiStage ? t('profiles.editor.multiStage') : t('profiles.editor.modelHelp')}
              // Pinned to the combobox's own id, so the label names the control.
              id="profile-model"
              label={t('profiles.editor.model')}
              required
            >
              <ModelCombobox
                disabled={editor.multiStage}
                emptyLabel={t('profiles.editor.noModelMatches')}
                id="profile-model"
                onSelect={(option) => update({ model: option.model, provider: option.provider })}
                options={options}
                placeholder={t('profiles.editor.chooseModel')}
                value={selected}
              />
            </FormField>
            <FormField help={t('profiles.editor.whenHelp')} label={t('profiles.editor.when')}>
              <Textarea onChange={(event) => update({ guidance: event.target.value })} rows={3}
                value={editor.draft.guidance} />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('profiles.editor.goodFor')}>
                <Input onChange={(event) => update({ intendedUses: event.target.value })}
                  value={editor.draft.intendedUses} />
              </FormField>
              <FormField label={t('profiles.editor.notFor')}>
                <Input onChange={(event) => update({ limitations: event.target.value })}
                  value={editor.draft.limitations} />
              </FormField>
              <FormField label={t('profiles.editor.speed')}>
                <Input onChange={(event) => update({ latencyExpectation: event.target.value })}
                  placeholder={t('profiles.editor.speedPlaceholder')} value={editor.draft.latencyExpectation} />
              </FormField>
              <FormField label={t('profiles.editor.data')}>
                <Input onChange={(event) => update({ dataHandling: event.target.value })}
                  placeholder={t('profiles.editor.dataPlaceholder')} value={editor.draft.dataHandling} />
              </FormField>
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[color:var(--tx)]">{t('profiles.editor.offer')}</p>
                <p className="mt-0.5 text-xs text-[color:var(--tx3)]">{t('profiles.editor.offerDetail')}</p>
              </div>
              <Switch
                checked={editor.draft.enabled}
                label={t(editor.draft.enabled ? 'profiles.editor.offerOff' : 'profiles.editor.offerOn')}
                onChange={(enabled) => update({ enabled })}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button className="admin-button admin-button-secondary" onClick={() => setEditor(null)} type="button">
                {commonT('cancel')}
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={saving || !editor.draft.name.trim() || !editor.draft.model}
                type="submit"
              >
                {saving ? commonT('saving') : editor.id ? commonT('save') : t('profiles.editor.create')}
              </button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  )
}
