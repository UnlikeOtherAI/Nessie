import { isCurrentTeamContent } from '../../../lib/team-content-context'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useTranslation } from 'react-i18next'
import { useRef, useState } from 'react'
import type { WorkflowTemplateRecord } from '../../../lib/api-client'
import { useCreateWorkflowTemplate } from '../../../facades/workflows/hooks'
import { FormError } from '../../shared/FormActions'
import { parseWorkflowImport } from './workflow-transfer'

/**
 * Imports a workflow template from a JSON file exported via
 * `downloadWorkflowExport`. Lives beside the search input in the workflows
 * list column — a secondary action, not the header's primary "New workflow".
 */

const importErrorKey = (error: string): string => ({
  'That file is not valid JSON.': 'invalidJson',
  'Expected a JSON object describing a workflow.': 'expectedWorkflowObject',
  'Missing or empty "name" field.': 'missingWorkflowName',
  'Missing "graph" object.': 'missingWorkflowGraph',
  '"graph.steps" must be a non-empty array.': 'missingWorkflowSteps',
  'Every step needs a string "id" and "type".': 'invalidWorkflowStep',
} as Record<string, string>)[error] ?? 'unknownImportError'

type WorkflowImportButtonProps = {
  onImported: (template: WorkflowTemplateRecord) => void
}

export function useWorkflowImport({ onImported }: WorkflowImportButtonProps) {
  const { t } = useTranslation('workflows')
  const [error, setError] = useState<string | undefined>()
  const content = useTeamContentContext()
  const createWorkflowTemplate = useCreateWorkflowTemplate()

  const importFile = async (file: File) => {
    setError(undefined)
    let raw: string
    try {
      raw = await file.text()
    } catch {
      setError(t('couldNotReadFile'))
      return
    }

    if (!isCurrentTeamContent(content)) return
    const result = parseWorkflowImport(raw)
    if (!result.ok) {
      setError(t(importErrorKey(result.error)))
      return
    }

    createWorkflowTemplate.mutate(
      {
        name: result.value.name,
        description: result.value.description,
        graph: result.value.graph,
        triggers: result.value.triggers,
      },
      {
        onSuccess: (template) => onImported(template),
        onError: () => setError(t('importFailed')),
      },
    )
  }

  return { t, importFile, error, setError, createWorkflowTemplate }
}

export const WorkflowImportButton = ({ onImported }: WorkflowImportButtonProps) => {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { t, importFile, error, setError, createWorkflowTemplate } = useWorkflowImport({ onImported })
  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setError(undefined)
    const file = event.target.files?.[0]
    // Reset so selecting the same file again still fires onChange.
    event.target.value = ''
    if (!file) return

    await importFile(file)
  }

  return (
    <div className="grid gap-2">
      <button
        className="admin-button admin-button-secondary"
        disabled={createWorkflowTemplate.isPending}
        onClick={() => fileInputRef.current?.click()}
        type="button"
      >
        {createWorkflowTemplate.isPending ? t('importing') : t('import')}
      </button>
      <input
        accept="application/json,.json"
        aria-label={t('import')}
        className="hidden"
        onChange={(event) => void handleFileChange(event)}
        ref={fileInputRef}
        type="file"
      />
      <FormError>{error}</FormError>
    </div>
  )
}
