import { useState } from 'react'

import { Pill, type PillTone } from '../../../primitives/Pill'
import { Switch } from '../../../primitives/Switch'
import { DataTable, type DataTableColumn } from '../../../shared/DataTable'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input, Select, Textarea } from '../../../shared/FormControls'
import { HelpButton, HelpRail, HelpRailGuideLink, HelpRailLayout, HelpRailSection, HelpRailTerms, useHelpRail } from '../../../shared/HelpRail'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { PageIcon } from './ModelsHome'
import { MODELS_GUIDE_HREF } from './ModelsHelpRail'

export type ProfileStatus = 'approved' | 'deprecated' | 'waiting'

/** One model profile: a model chosen for a kind of work, with a note on when to use it. */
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
  name: string
  provider: string
  providerDisplayName: string
  status: ProfileStatus
}

/** A model the editor may choose: available at the organisation. */
export type ProfileModelOption = {
  displayName: string
  model: string
  provider: string
  providerDisplayName: string
}

export type ProfileDraft = Omit<ProfileRow, 'displayName' | 'id' | 'providerDisplayName' | 'status'>

/** The five starting points offered while fewer than five profiles exist. */
export const PROFILE_STARTERS: ReadonlyArray<{ guidance: string; name: string }> = [
  { guidance: 'Economical, bounded inspection; report what is uncertain.', name: 'Quick discovery' },
  { guidance: 'Break the outcome down, test assumptions and make the hard calls.', name: 'Planning and reasoning' },
  { guidance: 'Produce the requested piece in its editable, native form.', name: 'Writing and production' },
  { guidance: 'Inspect pictures and screenshots when the model can read images.', name: 'Visual understanding' },
  { guidance: 'Check results against the brief and the source evidence.', name: 'Review and verification' },
]

export type ModelProfilesPageProps = {
  /** Opens the editor to start: a new profile, one from a starter, or one row's id. */
  initialEditor?: { kind: 'new' } | { kind: 'starter'; name: string } | { kind: 'profile'; id: string }
  initialHelpOpen?: boolean
  models: ProfileModelOption[]
  onApprove: (id: string) => void
  onBack: () => void
  onSave: (draft: ProfileDraft, id?: string) => void
  profiles: ProfileRow[]
  saving?: boolean
}

type Editor = { draft: ProfileDraft; id?: string }

const emptyDraft = (starter?: { guidance: string; name: string }): ProfileDraft => ({
  dataHandling: '', enabled: true, guidance: starter?.guidance ?? '', intendedUses: '', latencyExpectation: '',
  limitations: '', model: '', name: starter?.name ?? '', provider: '',
})

const draftOf = (row: ProfileRow): ProfileDraft => ({
  dataHandling: row.dataHandling, enabled: row.enabled, guidance: row.guidance, intendedUses: row.intendedUses,
  latencyExpectation: row.latencyExpectation, limitations: row.limitations, model: row.model, name: row.name,
  provider: row.provider,
})

const STATUS: Record<ProfileStatus, { label: string; tone: PillTone }> = {
  approved: { label: 'People can pick it', tone: 'success' },
  deprecated: { label: 'Retired', tone: 'muted' },
  waiting: { label: 'Waiting for approval', tone: 'warning' },
}

const pairValue = (pair: { model: string; provider: string }): string => `${pair.provider}\u0000${pair.model}`

const ProfilesHelpRail = ({ onClose }: { onClose: () => void }) => (
  <HelpRail id="profiles-help-heading" onClose={onClose}>
    <HelpRailSection title="What a profile is">
      A model chosen for a kind of work — quick discovery, careful review — with a note on when to use it. Anyone in
      the organisation can pick a profile for a task, so the note is for them, not for you.
    </HelpRailSection>
    <HelpRailSection title="Who decides">
      Anyone with this page can write a profile. An owner or admin approves it before people see it, and can switch
      it off at any time without deleting it. The model behind a profile still has to be available on AI models.
    </HelpRailSection>
    <HelpRailSection title="What the words mean">
      <HelpRailTerms
        terms={[
          { meaning: 'approved and on, so it is offered.', term: 'People can pick it' },
          { meaning: 'written but not yet approved by an owner or admin.', term: 'Waiting for approval' },
          { meaning: 'kept for the tasks that used it; not offered for new ones.', term: 'Retired' },
          { meaning: 'approved, but hidden for now.', term: 'Switched off' },
        ]}
      />
    </HelpRailSection>
    <HelpRailGuideLink href={MODELS_GUIDE_HREF} />
  </HelpRail>
)

/**
 * Admin › AI models › Model profiles: the organisation's named models for
 * kinds of work. One table, a New profile action, and the five suggested
 * starting points while there is room for them. A row opens its editor.
 */
export const ModelProfilesPage = ({
  initialEditor, initialHelpOpen, models, onApprove, onBack, onSave, profiles, saving = false,
}: ModelProfilesPageProps) => {
  const help = useHelpRail('admin-models-profiles', initialHelpOpen)
  const [editor, setEditor] = useState<Editor | null>(() => {
    if (!initialEditor) return null
    if (initialEditor.kind === 'new') return { draft: emptyDraft() }
    if (initialEditor.kind === 'starter') {
      return { draft: emptyDraft(PROFILE_STARTERS.find((starter) => starter.name === initialEditor.name)) }
    }
    const row = profiles.find((profile) => profile.id === initialEditor.id)
    return row ? { draft: draftOf(row), id: row.id } : null
  })
  const [modelSearch, setModelSearch] = useState('')
  const update = (next: Partial<ProfileDraft>) =>
    setEditor((current) => current ? { ...current, draft: { ...current.draft, ...next } } : current)

  const actions: PageHeaderAction[] = [
    { icon: 'plus', id: 'new', label: 'New profile', onSelect: () => setEditor({ draft: emptyDraft() }), primary: true, priority: 100 },
  ]
  const starters = profiles.length < 5
    ? PROFILE_STARTERS.filter((starter) => !profiles.some((profile) => profile.name === starter.name))
    : []

  const status = (row: ProfileRow) => (
    <div className="flex flex-wrap items-center gap-2">
      <Pill radius="chip" size="sm" tone={row.enabled || row.status !== 'approved' ? STATUS[row.status].tone : 'muted'}
        uppercase={false}>
        {row.status === 'approved' && !row.enabled ? 'Switched off' : STATUS[row.status].label}
      </Pill>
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
          Approve
        </button>
      ) : null}
    </div>
  )

  const columns: DataTableColumn<ProfileRow>[] = [
    {
      header: 'Profile',
      key: 'name',
      render: (row) => (
        <div className="min-w-0">
          <div className="break-words text-sm font-medium text-[color:var(--tx)]">{row.name}</div>
          <div className="mt-0.5 line-clamp-2 text-xs text-[color:var(--tx3)]">{row.guidance || 'No note yet on when to use it.'}</div>
          {/* On a phone the two folded columns read here, under the note. */}
          <div className="mt-1 grid gap-2 sm:hidden">
            <div className="text-xs text-[color:var(--tx3)]">{row.displayName} · {row.providerDisplayName}</div>
            {status(row)}
          </div>
        </div>
      ),
    },
    {
      header: 'Model',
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
      header: 'Status',
      key: 'status',
      render: status,
      secondary: true,
      width: '13rem',
    },
  ]

  const search = modelSearch.trim().toLowerCase()
  const choices = search
    ? models.filter((option) => `${option.displayName} ${option.model} ${option.providerDisplayName}`.toLowerCase().includes(search))
    : models
  const selected = editor ? pairValue(editor.draft) : ''
  const selectedListed = choices.some((option) => pairValue(option) === selected)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={actions}
        backLabel="Back to AI models"
        flowOwnsBack
        leading={<PageIcon name="bookmark" />}
        onBack={onBack}
        title="Model profiles"
      />
      <div className="admin-page-body min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <div className="mb-6 grid gap-3">
          <p className="max-w-3xl text-sm text-[color:var(--tx3)]">
            A model chosen for a kind of work, with a note on when to use it. Anyone in the organisation can pick a
            profile for a task.
          </p>
          <div className="flex items-center justify-between gap-3">
            <Pill radius="chip" size="sm" tone="muted" uppercase={false}>Organisation</Pill>
            {help.open ? null : <HelpButton onClick={() => help.setOpen(true)} />}
          </div>
        </div>
        <HelpRailLayout
          onClose={() => help.setOpen(false)}
          open={help.open}
          rail={<ProfilesHelpRail onClose={() => help.setOpen(false)} />}
          wide={help.wide}
        >
          {starters.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
              <span>{profiles.length === 0 ? 'Start from a suggestion:' : 'Add a suggested one:'}</span>
              {starters.map((starter) => (
                <button
                  className="admin-button admin-button-secondary admin-button-compact"
                  key={starter.name}
                  onClick={() => setEditor({ draft: emptyDraft(starter) })}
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
                No profiles yet. Start from a suggestion above, or press New profile.
              </p>
            }
            expandable={false}
            label="Model profiles"
            layout="fixed"
            onRowClick={(row) => setEditor({ draft: draftOf(row), id: row.id })}
            rowActionLabel={(row) => `Edit ${row.name}`}
            rowKey={(row) => row.id}
            rows={profiles}
          />
        </HelpRailLayout>
      </div>

      <Dialog
        onClose={() => setEditor(null)}
        open={editor !== null}
        size="lg"
        title={editor?.id ? 'Edit profile' : 'New profile'}
      >
        {editor ? (
          <form
            className="grid gap-4 p-4"
            onSubmit={(event) => {
              event.preventDefault()
              onSave(editor.draft, editor.id)
            }}
          >
            <FormField label="Name" required>
              <Input maxLength={100} onChange={(event) => update({ name: event.target.value })} required
                value={editor.draft.name} />
            </FormField>
            <FormField help="Only models that are available on AI models are listed." label="Model" required>
              <div className="grid gap-2">
                <Input
                  aria-label="Find a model"
                  onChange={(event) => setModelSearch(event.target.value)}
                  placeholder="Find a model…"
                  type="search"
                  value={modelSearch}
                />
                <Select
                  onChange={(event) => {
                    const [provider = '', model = ''] = event.target.value.split('\u0000')
                    update({ model, provider })
                  }}
                  required
                  value={selected}
                >
                  <option value="">Choose a model</option>
                  {!selectedListed && editor.draft.model ? (
                    <option value={selected}>{editor.draft.provider} / {editor.draft.model} (current)</option>
                  ) : null}
                  {choices.map((option) => (
                    <option key={pairValue(option)} value={pairValue(option)}>
                      {option.displayName} · {option.providerDisplayName}
                    </option>
                  ))}
                </Select>
              </div>
            </FormField>
            <FormField help="Shown to people choosing a profile for a task." label="When to use it">
              <Textarea onChange={(event) => update({ guidance: event.target.value })} rows={3}
                value={editor.draft.guidance} />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Good for">
                <Input onChange={(event) => update({ intendedUses: event.target.value })}
                  value={editor.draft.intendedUses} />
              </FormField>
              <FormField label="Not for">
                <Input onChange={(event) => update({ limitations: event.target.value })}
                  value={editor.draft.limitations} />
              </FormField>
              <FormField label="Speed to expect">
                <Input onChange={(event) => update({ latencyExpectation: event.target.value })} placeholder="e.g. a few seconds per answer" value={editor.draft.latencyExpectation} />
              </FormField>
              <FormField label="Where data goes">
                <Input onChange={(event) => update({ dataHandling: event.target.value })} placeholder="e.g. stays in the EU" value={editor.draft.dataHandling} />
              </FormField>
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[color:var(--tx)]">Offered to people</p>
                <p className="mt-0.5 text-xs text-[color:var(--tx3)]">Off keeps the profile without offering it.</p>
              </div>
              <Switch
                checked={editor.draft.enabled}
                label={editor.draft.enabled ? 'Stop offering this profile' : 'Offer this profile'}
                onChange={(enabled) => update({ enabled })}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button className="admin-button admin-button-secondary" onClick={() => setEditor(null)} type="button">Cancel</button>
              <button
                className="admin-button admin-button-primary"
                disabled={saving || !editor.draft.name.trim() || !editor.draft.model}
                type="submit"
              >
                {saving ? 'Saving…' : editor.id ? 'Save' : 'Create profile'}
              </button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </div>
  )
}
