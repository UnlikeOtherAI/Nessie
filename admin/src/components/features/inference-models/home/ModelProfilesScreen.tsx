import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Pill, type PillTone } from '../../../primitives/Pill'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import {
  HelpButton, HelpRail, HelpRailGuideLink, HelpRailLayout, HelpRailSection, HelpRailTerms, useHelpRail,
} from '../../../shared/HelpRail'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageIcon } from './ModelsHome'
import { MODELS_GUIDE_HREF } from './ModelsHelpRail'
import { ProfileEditorDialog, type ProfileEditorTarget } from './ProfileEditorDialog'

/** Offered: people can pick it. Hidden: saved, but nobody can. Retired: kept for the work that used it. */
export type ProfileStatus = 'hidden' | 'offered' | 'retired'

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
  onBack: () => void
  /** Writes a profile, or creates one without an id; rejects with the server's refusal. */
  onSave: (draft: ProfileEdit, id?: string) => Promise<unknown>
  profiles: ProfileRow[]
}

const emptyDraft = (starter?: { guidance: string; name: string }): ProfileEdit => ({
  dataHandling: '', enabled: true, guidance: starter?.guidance ?? '', intendedUses: '', latencyExpectation: '',
  limitations: '', model: '', name: starter?.name ?? '', provider: '',
})

const draftOf = (row: ProfileRow): ProfileEdit => ({
  dataHandling: row.dataHandling, enabled: row.enabled, guidance: row.guidance, intendedUses: row.intendedUses,
  latencyExpectation: row.latencyExpectation, limitations: row.limitations, model: row.model, name: row.name,
  provider: row.provider,
})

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
            { meaning: t('help.profiles.hiddenMeaning'), term: t('help.profiles.hidden') },
            { meaning: t('help.profiles.retiredMeaning'), term: t('help.profiles.retired') },
          ]}
        />
      </HelpRailSection>
      <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
    </HelpRail>
  )
}

const PILLS: Record<ProfileStatus, PillTone> = { hidden: 'muted', offered: 'success', retired: 'muted' }

/**
 * Admin › AI models › Model profiles: the organisation's named models for
 * kinds of work. One table, a New profile action, and the five suggested
 * starting points while there is room for them. A row opens its editor.
 */
export const ModelProfilesScreen = ({
  initialEditor, initialHelpOpen, models, onBack, onSave, profiles,
}: ModelProfilesScreenProps) => {
  const { t } = useTranslation('aiModels')
  const help = useHelpRail('admin-models-profiles', initialHelpOpen)
  const [editor, setEditor] = useState<ProfileEditorTarget | null>(() => {
    if (!initialEditor) return null
    if (initialEditor.kind === 'new') return { draft: emptyDraft(), multiStage: false }
    const row = profiles.find((profile) => profile.id === initialEditor.id)
    return row ? { draft: draftOf(row), id: row.id, multiStage: row.multiStage } : null
  })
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

  const status = (row: ProfileRow) => (
    <Pill radius="chip" tone={PILLS[row.status]} uppercase={false}>{t(`profiles.status.${row.status}`)}</Pill>
  )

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
      width: '9rem',
    },
  ]

  return (
    <HelpRailLayout
      onClose={() => help.setOpen(false)}
      open={help.open}
      rail={<ProfilesHelpRail onClose={() => help.setOpen(false)} />}
      wide={help.wide}
    >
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
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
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
        </div>
      </div>

      {editor ? (
        <ProfileEditorDialog
          editor={editor}
          // One editor per opening, so a second profile never inherits the first one's queue.
          key={editor.id ?? 'new'}
          models={models}
          onClose={() => setEditor(null)}
          onSave={onSave}
        />
      ) : null}
    </HelpRailLayout>
  )
}
