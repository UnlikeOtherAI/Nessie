import { useTaskItemForm, type TaskItemProps } from './useTaskItemForm'
import { FormField } from '../../shared/FormField'
import { Select, Textarea } from '../../shared/FormControls'
import { FormActions, FormError } from '../../shared/FormActions'
import { PaginationFooter } from '../../shared/PaginationFooter'
import { QueryState } from '../../shared/QueryState'
import { SaveStatus } from '../../shared/SaveStatus'

/**
 * One item of a batch job. A new item is added with its one button; an
 * existing one saves as it changes: its instructions and input when typing
 * rests or the field is left, its input type and prerequisites when they are
 * picked. Empty instructions, or JSON that does not parse yet, are held with
 * their rule shown, and sent once they hold.
 */
export const TaskSetItemEditor = (props: TaskItemProps) => {
  const { item } = props
  const { t, draft, writes, failure, preceding, submit, jsonInvalid, change,
    create, promptError, updatePrompt } = useTaskItemForm(props)
  return (
    <form noValidate onBlur={item ? writes.flush : undefined} onSubmit={(event) => {
      event.preventDefault()
      create()
    }}>
      <fieldset className="grid min-w-0 gap-4" disabled={submit.isPending}>
        <FormField error={promptError} label={t('item.instructions')} required>
          <Textarea onChange={(event) => updatePrompt(event.target.value)}
            rows={4} value={draft.prompt} />
        </FormField>
        <FormField label={t('item.inputType')}>
          <Select onChange={(event) => change({ inputType: event.target.value })} value={draft.inputType}>
            <option value="text">{t('item.text')}</option><option value="json">{t('item.json')}</option>
          </Select>
        </FormField>
        <FormField error={submit.fieldErrors.input ?? (jsonInvalid ? t('item.jsonInvalid') : undefined)}
          label={t('item.inputData')}>
          <Textarea onChange={(event) => change({ inputText: event.target.value }, true)}
            rows={5} value={draft.inputText} />
        </FormField>
        <QueryState errorLabel={t('item.earlierError')} loadingLabel={t('item.earlierLoading')} query={preceding.query}>
          {() => <>
            <FormField error={submit.fieldErrors.dependencies} help={t('item.dependencyHelp')}
              label={t('item.addPrerequisite')}>
              <Select onChange={(event) => {
                if (!event.target.value) return
                change({ dependencies: [...new Set([...draft.dependencies, event.target.value])] })
              }} value="">
                <option value="">{t('item.chooseEarlier')}</option>
                {preceding.items.filter((candidate) => !item || candidate.sequence < item.sequence).map((candidate) =>
                  <option disabled={draft.dependencies.includes(candidate.id)} key={candidate.id} value={candidate.id}>
                    {t('item.itemSequence', { sequence: candidate.sequence, content: candidate.sourceLocator ?? candidate.prompt.slice(0, 80) })}
                  </option>,
                )}
              </Select>
            </FormField>
            <PaginationFooter {...preceding} />
          </>}
        </QueryState>
        {draft.dependencies.length ? <ul className="grid gap-2" aria-label={t('item.selectedPrerequisites')}>
          {draft.dependencies.map((id) => <li className="flex items-center justify-between gap-3" key={id}>
            <span className="text-sm">{preceding.items.find((candidate) => candidate.id === id)?.prompt || t('item.itemId', { id: id.slice(0, 8) })}</span>
            <button aria-label={t('item.removePrerequisite', { id: id.slice(0, 8) })} className="admin-button admin-button-secondary"
              onClick={() => change({ dependencies: draft.dependencies.filter((entry) => entry !== id) })} type="button">{t('item.remove')}</button>
          </li>)}
        </ul> : null}
        {item ? <SaveStatus error={failure} onRetry={writes.retry} state={writes.state} /> : <>
          <FormError>{submit.formError}</FormError>
          <FormActions>
            <button className="admin-button admin-button-primary" disabled={submit.isPending || jsonInvalid} type="submit">
              {submit.isPending ? t('item.adding') : t('item.add')}
            </button>
          </FormActions>
        </>}
      </fieldset>
    </form>
  )
}
