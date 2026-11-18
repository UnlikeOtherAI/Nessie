import {
  AGENT_PACKAGE_FORMAT,
  AgentPackageSchema,
  type AgentPackage,
  type AgentPackagePlacement,
} from '@nessie/schemas/agent-packages'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import {
  agentTemplateProblems,
  useSaveAgentTemplate,
  useUploadAgentTemplate,
} from '../../../facades/agent-templates/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Notice } from '../../primitives/Notice'
import { Dialog } from '../../shared/Dialog'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { agentTemplatePath, slugFromName } from './agent-template-view'

/**
 * What a refused package or save said was wrong, one reason per line; else
 * `message`, which the caller reads from its own failed call.
 */
export const TemplateProblems = ({ error, heading, message }: {
  error: unknown
  /** Said above the reasons, when the list alone would not say what was refused. */
  heading?: string
  message: string
}) => {
  const problems = agentTemplateProblems(error)
  return (
    <Notice data-testid="template-problems" role="alert" tone="danger">
      {problems.length > 0 ? (
        <>
          {heading ? <p className="mb-1 font-medium">{heading}</p> : null}
          <ul className="grid list-disc gap-1 pl-4">
            {problems.map((problem) => <li key={problem}>{problem}</li>)}
          </ul>
        </>
      ) : message}
    </Notice>
  )
}

/**
 * Uploading a package: one file, then the template's own page, which is the
 * review. The upload becomes the template's working copy and its safety check
 * starts by itself; what teams are offered does not change.
 */
export const UploadPackageDialog = ({ onClose, replacing }: {
  onClose: () => void
  /** The template whose working copy this replaces, when opened from its page. */
  replacing?: string
}) => {
  const { t } = useTranslation('agentStore')
  const upload = useUploadAgentTemplate()
  const navigate = useOpenRoute()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [missing, setMissing] = useState(false)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!file) {
      setMissing(true)
      return
    }
    upload.mutate(file, {
      onSuccess: (imported) => {
        onClose()
        // The page says once what else the upload did: skills added, pictures kept.
        void navigate(`${agentTemplatePath(imported.template.key)}?tab=check`,
          { state: { importReport: imported.report } })
      },
    })
  }

  return (
    <Dialog dismissDisabled={upload.isPending} onClose={onClose} open title={t('templates.uploadDialog.title')}>
      <form className="grid gap-4" data-testid="template-upload-form" noValidate onSubmit={submit}>
        <p className="text-sm text-[color:var(--tx2)]">
          {replacing ? t('templates.uploadDialog.replaces', { name: replacing }) : t('templates.uploadDialog.intro')}
        </p>
        <FormField error={missing && !file ? t('templates.uploadDialog.fileRequired') : undefined}
          help={t('templates.uploadDialog.fileHelp')} label={t('templates.uploadDialog.file')} required>
          <input accept=".zip,application/zip" className="admin-input" data-testid="template-upload-file"
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null)
              upload.reset()
            }}
            ref={input} type="file" />
        </FormField>
        {upload.isError ? (
          <TemplateProblems error={upload.error} heading={t('templates.uploadDialog.refusedTitle')}
            message={formErrorMessage(upload.error, t('templates.uploadDialog.failed'))} />
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button className="admin-button admin-button-secondary" disabled={upload.isPending} onClick={onClose}
            type="button">{t('templates.cancel')}</button>
          {/* A refused file stays refused: Upload waits for another one to be chosen. */}
          <button className="admin-button admin-button-primary" disabled={upload.isPending || upload.isError}
            type="submit">
            {upload.isPending ? t('templates.uploadDialog.uploading') : t('templates.uploadDialog.upload')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

/**
 * A template started here rather than uploaded: its lead agent and where it
 * is offered. Everything else is filled in on the template's page; nothing is
 * offered to a team until it is checked and published there.
 */
export const NewTemplateDialog = ({ onClose, takenKeys }: { onClose: () => void; takenKeys: readonly string[] }) => {
  const { t } = useTranslation('agentStore')
  const navigate = useOpenRoute()
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [summary, setSummary] = useState('')
  const [instructions, setInstructions] = useState('')
  const [placement, setPlacement] = useState<AgentPackagePlacement>('store')
  const [attempted, setAttempted] = useState(false)
  const key = slugFromName(name, new Set(takenKeys), 40)
  const save = useSaveAgentTemplate(key)
  const complete = [name, role, summary, instructions].every((value) => value.trim().length > 0)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setAttempted(true)
    if (!complete) return
    const draft: AgentPackage = {
      agents: [{
        id: key.slice(0, 30).replace(/-+$/u, ''), instructions: instructions.trim(), name: name.trim(),
        personality: '', role: role.trim(),
      }],
      format: AGENT_PACKAGE_FORMAT,
      interface: 'work',
      key,
      lead: key.slice(0, 30).replace(/-+$/u, ''),
      minimumAge: null,
      offeredTo: 'everyone',
      placement,
      // A ready-made sub-agent's purpose starts as its summary; its own field is on the template's page.
      ...(placement === 'sub_agent' ? { purpose: summary.trim() } : {}),
      summary: summary.trim(),
      team: [],
    }
    const parsed = AgentPackageSchema.safeParse(draft)
    if (!parsed.success) return
    save.mutate({ package: parsed.data, revision: 0 }, {
      onSuccess: (detail) => {
        onClose()
        void navigate(agentTemplatePath(detail.key))
      },
    })
  }
  const required = (value: string) => (attempted && !value.trim() ? t('templates.required') : undefined)

  return (
    <Dialog dismissDisabled={save.isPending} onClose={onClose} open title={t('templates.newDialog.title')}>
      <form className="grid gap-4" data-testid="template-new-form" noValidate onSubmit={submit}>
        <p className="text-sm text-[color:var(--tx2)]">{t('templates.newDialog.intro')}</p>
        <FormField error={required(name)} label={t('templates.agent.name')} required>
          <Input maxLength={80} onChange={(event) => setName(event.target.value)} value={name} />
        </FormField>
        <FormField error={required(role)} help={t('templates.agent.roleHelp')} label={t('templates.agent.role')}
          required>
          <Input maxLength={200} onChange={(event) => setRole(event.target.value)} value={role} />
        </FormField>
        <FormField label={t('templates.listing.placement')} required>
          <Select onChange={(event) => setPlacement(event.target.value as AgentPackagePlacement)} value={placement}>
            <option value="store">{t('templates.placement.store')}</option>
            <option value="sub_agent">{t('templates.placement.sub_agent')}</option>
          </Select>
        </FormField>
        <FormField error={required(summary)} help={t('templates.listing.summaryHelp')}
          label={t('templates.listing.summary')} required>
          <Textarea maxLength={400} onChange={(event) => setSummary(event.target.value)} rows={2} value={summary} />
        </FormField>
        <FormField error={required(instructions)} help={t('templates.agent.instructionsHelp')}
          label={t('templates.agent.instructions')} required>
          <Textarea maxLength={20_000} onChange={(event) => setInstructions(event.target.value)} rows={6}
            value={instructions} />
        </FormField>
        {save.isError ? (
          <TemplateProblems error={save.error} message={formErrorMessage(save.error, t('templates.saveFailed'))} />
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button className="admin-button admin-button-secondary" disabled={save.isPending} onClick={onClose}
            type="button">{t('templates.cancel')}</button>
          <button className="admin-button admin-button-primary" disabled={save.isPending} type="submit">
            {save.isPending ? t('templates.saving') : t('templates.newDialog.create')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
