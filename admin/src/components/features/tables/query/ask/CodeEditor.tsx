import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableQuery } from '@nessie/schemas'
import { Textarea } from '../../../../shared/FormControls'
import { partsFromQuery } from '../../query-state'
import { checkQueryText, type CodeContext } from '../code-problems'
import { builderCanDraw } from './drawable'

type CodeEditorProps = {
  /** The document the editor opens with. */
  initial: string
  context: CodeContext
  onApply: (query: TableQuery, drawable: boolean) => void
  onClose: () => void
}

/**
 * Edit as code (advanced): the query document as text, and Apply. Each
 * problem is a sentence under the editor and nothing applies; a document the
 * builder cannot draw becomes the plan and stays here, saying so.
 * docs/plans/2026-11-17-team-databases/interface.md → "4. Ask a question"
 */
export const CodeEditor = ({ context, initial, onApply, onClose }: CodeEditorProps) => {
  const { t } = useTranslation('tablesQuery')
  const id = useId()
  const [text, setText] = useState(initial)
  const [problems, setProblems] = useState<string[]>([])
  const [kept, setKept] = useState(false)

  const apply = () => {
    const checked = checkQueryText(text, context)
    if (!checked.ok) { setProblems(checked.problems); setKept(false); return }
    setProblems([])
    const drawable = builderCanDraw(partsFromQuery(checked.query), context.fields, context.locale)
    setKept(!drawable)
    onApply(checked.query, drawable)
  }

  return (
    <div className="grid gap-2 border-t border-[color:var(--sep)] pt-3" data-testid="code-editor">
      <label className="text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]" htmlFor={id}>
        {t('code.label')}
      </label>
      <Textarea className="min-h-56 w-full" id={id} mono onChange={(event) => { setText(event.target.value);
        setKept(false) }} spellCheck={false} value={text} />
      {problems.length > 0 ? (
        <ul className="grid gap-1 text-sm text-[color:var(--danger-text)]" data-testid="code-problems" role="alert">
          {problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
      ) : null}
      {kept ? <p className="text-sm text-[color:var(--tx2)]" role="status">{t('code.kept')}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button className="admin-button admin-button-primary" onClick={apply} type="button">{t('code.apply')}</button>
        <button className="admin-button admin-button-secondary" onClick={onClose} type="button">
          {t('code.close')}
        </button>
      </div>
    </div>
  )
}
