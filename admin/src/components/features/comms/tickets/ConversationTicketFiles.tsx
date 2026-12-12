import { useTranslation } from 'react-i18next'
import type { CommsTicketDraftFile } from '@nessie/schemas'

import { Checkbox } from '../../../primitives/Checkbox'

type ConversationTicketFilesProps = {
  files: CommsTicketDraftFile[]
  ticked: ReadonlySet<string>
  projectName: string | null
  onToggle: (attachmentId: string, checked: boolean) => void
}

/**
 * Below the description: the conversation's files to copy into the ticket,
 * those the draft named already ticked, and who will be able to read what is
 * created. The ticket's readers are the project's, not the conversation's, so
 * the person decides here what crosses (docs/standards/disclosure-boundaries.md).
 */
export const ConversationTicketFiles = ({ files, ticked, projectName, onToggle }: ConversationTicketFilesProps) => {
  const { t } = useTranslation('comms')
  return (
    <div className="grid gap-2 text-sm">
      {files.length > 0 ? (
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-xs font-semibold uppercase text-[color:var(--tx3)]">{t('tickets.files')}</legend>
          {files.map((file) => (
            <Checkbox
              checked={ticked.has(file.attachmentId)}
              key={file.attachmentId}
              label={file.name}
              onChange={(checked) => onToggle(file.attachmentId, checked)}
            />
          ))}
        </fieldset>
      ) : null}
      {projectName ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {files.length > 0 ? t('tickets.audienceWithFiles', { project: projectName })
            : t('tickets.audience', { project: projectName })}
        </p>
      ) : null}
    </div>
  )
}
