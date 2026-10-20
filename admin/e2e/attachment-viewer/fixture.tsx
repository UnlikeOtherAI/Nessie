import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AttachmentRecordSchema } from '@nessie/schemas'
import { MessageAttachments } from '../../src/components/shared/MessageAttachments'
import { EmailMessageAttachments } from '../../src/components/features/mailbox/EmailMessageAttachments'
import { useAttachmentViewer } from '../../src/components/shared/AttachmentViewer'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const files = [
  ['pasted-source.txt', 'text/plain'],
  ['settings.json', 'application/json'],
  ['component.tsx', 'application/octet-stream'],
  ['report.pdf', 'application/pdf'],
  ['archive.zip', 'application/zip'],
].map(([filename, mime], index) => AttachmentRecordSchema.parse({
  id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  organizationId: '10000000-0000-4000-8000-000000000099', filename, mime,
  kind: 'file', sizeBytes: '246810', hasThumbnail: false, createdAt: '2026-10-20T12:00:00Z',
}))
const token = 'attachment-viewer-fixture'
const session = { token } as AuthSessionContextValue
activateTeamContent({ apiOrigin: location.origin, userId: 'viewer', organizationId: 'org', teamId: 'team' })

const Fixture = () => {
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  return (
    <main className="min-h-screen bg-[color:var(--main)] p-4 text-[color:var(--tx)]">
      <h1 className="text-xl">Chat files</h1>
      <section aria-label="Chat files"><MessageAttachments attachments={files} onOpenAttachment={openAttachment} /></section>
      <h2 className="mt-8 text-lg">Received mail files</h2>
      <EmailMessageAttachments attachments={files.map((file) => ({ ...file, sizeBytes: Number(file.sizeBytes) }))}
        onOpen={openAttachment} token={token} />
      {attachmentViewer}
    </main>
  )
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={session}>
    <BrowserRouter><LocalBackProvider><Fixture /></LocalBackProvider></BrowserRouter>
  </AuthSessionContext.Provider>,
)
