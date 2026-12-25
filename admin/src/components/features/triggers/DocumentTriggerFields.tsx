import { useEffect, useMemo, type Dispatch, type SetStateAction } from 'react'
import { DOCUMENT_TRIGGER_QUIET_SECONDS } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useKnowledgePages, useKnowledgeSpaces } from '../../../facades/knowledge/hooks'
import { Checkbox } from '../../primitives/Checkbox'
import { LabelPill } from '../../primitives/LabelPill'
import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { SwitchRow } from '../../shared/SwitchRow'
import { TokenInput } from '../../shared/TokenInput'
import { useDisplayedKnowledgeSpace } from '../knowledge/KnowledgeProvider'
import {
  DOCUMENT_TRIGGER_MAX_LABELS,
  DOCUMENT_TRIGGER_MAX_PAGES,
  documentPickerOptions,
  getDefaultDocumentState,
  isProjectDocumentsSpace,
  spaceNarrowerThanChannel,
  type DocumentFieldErrors,
  type DocumentTriggerFormState,
} from './document-trigger-form'
import { formatQuietWindow } from './document-trigger-presentation'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'
import { TriggerFieldError, TriggerFieldSection, triggerFieldErrorAria } from './TriggerFieldParts'

/**
 * The `document_changed` fields of the Triggers editor
 * (docs/plans/2026-09-23-ticket-driven-agents/triggers.md → "`document_changed`").
 * The space, its folder and its pages are picked, never typed — the space from
 * the chosen channel's project, each folder and page by its path — and a
 * server refusal lands on the field it names. It says what never wakes the
 * agent (its own saves; a spreadsheet's), because a person looking at a quiet
 * trigger otherwise has no way to learn why.
 */

type DocumentTriggerFieldsProps = {
  errors: DocumentFieldErrors
  form: TriggerFormState
  /** The project of the chosen channel: the only project whose spaces this trigger may watch. */
  projectId: string | null
  setForm: Dispatch<SetStateAction<TriggerFormState>>
}

export function useDocumentTriggerFields({ form, projectId, setForm }:
  Omit<DocumentTriggerFieldsProps, 'errors'>) {
  const { t } = useTranslation('triggers')
  const state = form.document ?? getDefaultDocumentState()
  const spacesQuery = useKnowledgeSpaces(projectId ?? undefined, Boolean(projectId))
  const spaces = spacesQuery.items
  const chosen = useDisplayedKnowledgeSpace(spaces, state.spaceId || undefined)
  const { data: pages = [] } = useKnowledgePages(state.spaceId || undefined)
  const options = useMemo(() => documentPickerOptions(pages, state), [pages, state])

  const patch = (next: Partial<DocumentTriggerFormState>) =>
    setForm((current) => ({ ...current, document: { ...(current.document ?? getDefaultDocumentState()), ...next } }))

  // No space yet, or one of another project (the channel moved): the project's
  // own Documents space. A space this list does not show but the person can
  // still read — a later page of it — is kept; one they cannot read is left
  // for the server to name.
  const listed = spacesQuery.query.isSuccess
  const foreign = Boolean(state.spaceId) && chosen !== null && chosen.projectId !== projectId
  useEffect(() => {
    if (!listed || (state.spaceId && !foreign)) return
    const fallback = spaces.find(isProjectDocumentsSpace)
      ?? spaces.find((space) => !spaceNarrowerThanChannel(space))
      ?? spaces[0]
    const next = fallback?.id ?? ''
    if (next === state.spaceId) return
    setForm((current) => ({
      ...current,
      document: { ...(current.document ?? getDefaultDocumentState()), folderPageId: '', pageIds: [], spaceId: next },
    }))
  }, [foreign, listed, setForm, spaces, state.spaceId])

  const spaceOptions = chosen && !foreign && !spaces.some((space) => space.id === chosen.id)
    ? [...spaces, chosen]
    : spaces
  const pageLabel = new Map(options.pages.map((page) => [page.id, page.label]))
  const knownPageIds = new Set(pages.map((page) => page.id))
  // A page outside what is now watched never fires, so it leaves the list;
  // one this list cannot show is left for the server to name.
  const keepPages = (next: Pick<DocumentTriggerFormState, 'folderPageId' | 'kinds'>) => {
    const still = new Set(documentPickerOptions(pages, { ...state, ...next }).pages.map((page) => page.id))
    return state.pageIds.filter((id) => still.has(id) || !knownPageIds.has(id))
  }
  const quiet = Number(state.quietSeconds)

  return { t, state, options, patch, spaceOptions, pageLabel, keepPages, quiet }
}

export const DocumentTriggerFields = ({ errors, form, projectId, setForm }: DocumentTriggerFieldsProps) => {
  const { t, state, options, patch, spaceOptions, pageLabel, keepPages, quiet } =
    useDocumentTriggerFields({ form, projectId, setForm })
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <div className="grid content-start gap-1.5">
        <label className={fieldLabelClass} htmlFor="document-trigger-space">{t('document.space')}</label>
        <select
          className="admin-input"
          {...triggerFieldErrorAria('spaceId', errors.spaceId)}
          id="document-trigger-space"
          onChange={(event) => patch({ folderPageId: '', pageIds: [], spaceId: event.target.value })}
          value={state.spaceId}
        >
          {spaceOptions.length === 0 ? <option value="">{t('document.noSpace')}</option> : null}
          {spaceOptions.map((space) => {
            const narrower = spaceNarrowerThanChannel(space)
            return (
              <option disabled={Boolean(narrower) && space.id !== state.spaceId} key={space.id} value={space.id}>
                {narrower ? `${space.name} — ${narrower}` : space.name}
              </option>
            )
          })}
        </select>
        <p className="text-xs text-[color:var(--tx3)]">
          {t('document.spaceAudienceHelp')}
        </p>
        <TriggerFieldError field="spaceId" message={errors.spaceId} />
      </div>

      <div className="grid content-start gap-1.5">
        <label className={fieldLabelClass} htmlFor="document-trigger-folder">{t('document.folder')}</label>
        <select
          className="admin-input"
          {...triggerFieldErrorAria('folderPageId', errors.folderPageId)}
          id="document-trigger-folder"
          onChange={(event) => patch({
            folderPageId: event.target.value,
            pageIds: keepPages({ folderPageId: event.target.value, kinds: state.kinds }),
          })}
          value={state.folderPageId}
        >
          <option value="">{t('document.wholeSpace')}</option>
          {options.folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.label}</option>)}
        </select>
        <p className="text-xs text-[color:var(--tx3)]">{t('document.folderHelp')}</p>
        <TriggerFieldError field="folderPageId" message={errors.folderPageId} />
      </div>

      <div className="grid gap-1.5 md:col-span-2" role="group" {...triggerFieldErrorAria('pageIds', errors.pageIds)}>
        <label className={fieldLabelClass} htmlFor="document-trigger-pages">
          {t('document.pages')} <span className="normal-case tracking-normal opacity-70">{t('editor.optional')}</span>
        </label>
        <TokenInput
          ariaLabel={t('document.pages')}
          id="document-trigger-pages"
          onAdd={(id) => patch({ pageIds: [...new Set([...state.pageIds, id])].slice(0, DOCUMENT_TRIGGER_MAX_PAGES) })}
          onRemove={(id) => patch({ pageIds: state.pageIds.filter((entry) => entry !== id) })}
          options={options.pages}
          placeholder={state.folderPageId ? t('document.everyPageFolder') : t('document.everyPageSpace')}
          tokens={state.pageIds.map((id) => ({ id, label: pageLabel.get(id) ?? t('document.unlistedPage') }))}
        />
        <p className="text-xs text-[color:var(--tx3)]">
          {t('document.pagesHelp', { max: DOCUMENT_TRIGGER_MAX_PAGES })}
        </p>
        <TriggerFieldError field="pageIds" message={errors.pageIds} />
      </div>

      <div className="grid gap-1.5 md:col-span-2" role="group" {...triggerFieldErrorAria('labels', errors.labels)}>
        <label className={fieldLabelClass} htmlFor="document-trigger-labels">
          {t('document.labels')} <span className="normal-case tracking-normal opacity-70">{t('editor.optional')}</span>
        </label>
        <TokenInput
          ariaLabel={t('document.labels')}
          createLabel={(text) => t('document.watchLabel', { label: text })}
          id="document-trigger-labels"
          onAdd={(label) => patch({
            labels: [...new Set([...state.labels, label])].slice(0, DOCUMENT_TRIGGER_MAX_LABELS),
          })}
          onCreate={async (text) => ({ id: text.trim() })}
          onRemove={(label) => patch({ labels: state.labels.filter((entry) => entry !== label) })}
          options={options.labels.map((label) => ({ id: label, label }))}
          placeholder={t('document.anyLabel')}
          renderToken={(token, remove) => <LabelPill color="" name={token.label} onRemove={remove} size="sm" />}
          tokens={state.labels.map((label) => ({ id: label, label }))}
        />
        <p className="text-xs text-[color:var(--tx3)]">{t('document.labelsHelp')}</p>
        <TriggerFieldError field="labels" message={errors.labels} />
      </div>

      <TriggerFieldSection
        error={errors.kinds}
        errorField="kinds"
        hint={t('document.spreadsheetHint')}
        title={t('document.wakeTitle')}
      >
        <div className="grid gap-2 sm:grid-cols-2" role="group" {...triggerFieldErrorAria('kinds', errors.kinds)}>
          {(['document', 'file'] as const).map((kind) => (
            <Checkbox
              checked={state.kinds.includes(kind)}
              description={t(`document.kinds.${kind}.description`)}
              key={kind}
              label={t(`document.kinds.${kind}.label`)}
              onChange={(on) => {
                const kinds = on ? [...new Set([...state.kinds, kind])] : state.kinds.filter((entry) => entry !== kind)
                patch({ kinds, pageIds: keepPages({ folderPageId: state.folderPageId, kinds }) })
              }}
            />
          ))}
        </div>
        <TriggerFieldError field="kinds" message={errors.kinds} />
        <div role="group" {...triggerFieldErrorAria('fireOn', errors.fireOn)}>
        <ChoiceGroup
          label={t('document.fireOnLabel')}
          labelHidden
          onChange={(fireOn) => patch({ fireOn })}
          options={[{ label: t('document.fireOn.save'), value: 'save' }, { label: t('document.fireOn.publish'), value: 'publish' }]}
          value={state.fireOn}
          variant="inline"
        />
        </div>
        <p className="text-xs text-[color:var(--tx3)]">{t(`document.fireOnHint.${state.fireOn}`)}</p>
        <TriggerFieldError field="fireOn" message={errors.fireOn} />
        <div role="group" {...triggerFieldErrorAria('includeAgentEdits', errors.includeAgentEdits)}>
        <SwitchRow
          checked={state.includeAgentEdits}
          description={t('document.includeAgentEditsHelp')}
          label={t('document.includeAgentEdits')}
          onChange={(includeAgentEdits) => patch({ includeAgentEdits })}
        />
        </div>
        <TriggerFieldError field="includeAgentEdits" message={errors.includeAgentEdits} />
      </TriggerFieldSection>

      <div className="grid content-start gap-1.5">
        <label className={fieldLabelClass} htmlFor="document-trigger-quiet">{t('document.quietWindow')}</label>
        <input
          className="admin-input"
          {...triggerFieldErrorAria('quietSeconds', errors.quietSeconds)}
          id="document-trigger-quiet"
          inputMode="numeric"
          max={DOCUMENT_TRIGGER_QUIET_SECONDS.max}
          min={DOCUMENT_TRIGGER_QUIET_SECONDS.min}
          onChange={(event) => patch({ quietSeconds: event.target.value })}
          type="number"
          value={state.quietSeconds}
        />
        <p className="text-xs text-[color:var(--tx3)]">
          {t('document.quietHelp', { window: Number.isInteger(quiet) && quiet > 0 ? formatQuietWindow(quiet) : '' })}
        </p>
        <TriggerFieldError field="quietSeconds" message={errors.quietSeconds} />
      </div>

      <div className="grid gap-1.5 md:col-span-2">
        <label className={fieldLabelClass} htmlFor="document-trigger-instructions">{t('document.instructions')}</label>
        <textarea
          className="admin-input min-h-20"
          {...triggerFieldErrorAria('instructions', errors.instructions)}
          id="document-trigger-instructions"
          onChange={(event) => patch({ instructions: event.target.value })}
          placeholder={t('document.instructionsExample')}
          value={state.instructions}
        />
        <p className="text-xs text-[color:var(--tx3)]">
          {t('document.instructionsHelp')}
        </p>
        <TriggerFieldError field="instructions" message={errors.instructions} />
      </div>
    </div>
  )
}
