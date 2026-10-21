import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createPageTools } from '@nessie/site-agent-browser'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import i18next from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { MarkdownEditor } from '../../src/components/shared/markdown-editor/MarkdownEditor'
import { knowledgeMarkdownDocument, RichTextEditor } from '../../src/components/features/knowledge/RichTextEditor'
import { MentionInput, type MentionInputHandle } from '../../src/components/shared/MentionInput'
import { MarkdownEditInput } from '../../src/components/features/channels/MarkdownEditInput'
import common from '../../src/i18n/locales/en-GB/common.json'
import channels from '../../src/i18n/locales/en-GB/channels.json'
import knowledgeContent from '../../src/i18n/locales/en-GB/knowledgeContent.json'
import '../../src/styles.css'

const localization = i18next.createInstance()
await localization.use(initReactI18next).init({ lng: 'en-GB', fallbackLng: 'en-GB',
  resources: { 'en-GB': { common, channels, knowledgeContent } }, interpolation: { escapeValue: false } })
let epoch = crypto.randomUUID()
let retirements = 0
let documentEditor: Editor | null = null
const tools = createPageTools({ document, epoch: () => epoch, roots: () => [document.querySelector('main')!],
  back: () => undefined, showHelp: () => false,
  onCapabilitiesChanged: () => { epoch = crypto.randomUUID(); retirements++ },
})
const Fixture = () => {
  const [markdown, setMarkdown] = useState('PRIVATE_MARKDOWN_ORIGINAL')
  const [documentBody, setDocumentBody] = useState('<p>PRIVATE_DOCUMENT_ORIGINAL</p>')
  const [message, setMessage] = useState('PRIVATE_MESSAGE_ORIGINAL')
  const [mention, setMention] = useState('PRIVATE_MENTION_ORIGINAL')
  const mentionRef = useRef<MentionInputHandle>(null)
  useEffect(() => mentionRef.current?.setText('PRIVATE_MENTION_ORIGINAL'), [])
  return <main className="mx-auto grid max-w-3xl gap-6 p-5">
    <h1 className="text-xl">Shared editor owners</h1>
    <section><h2>Markdown description</h2>
      <MarkdownEditor ariaLabel="Markdown description" onChange={setMarkdown} value={markdown} />
      <input aria-label="Markdown state" data-nessie-private readOnly value={markdown} />
    </section>
    <section><h2>Document body</h2><RichTextEditor onChange={setDocumentBody}
      onEditorDiagnostic={(editor) => { documentEditor = editor }} value={documentBody} />
      <input aria-label="Document state" data-nessie-private readOnly value={documentBody} />
    </section>
    <section><h2>Message draft</h2><MarkdownEditInput onCancel={() => undefined}
      onChange={setMessage} onSubmit={() => undefined} value={message} />
      <input aria-label="Message state" data-nessie-private readOnly value={message} />
    </section>
    <section><h2>Channel draft</h2><MentionInput entities={[]} maxLength={1000} onChange={setMention}
      onSubmit={() => undefined} placeholder="Channel draft" ref={mentionRef} />
      <input aria-label="Channel state" data-nessie-private readOnly value={mention} />
    </section>
  </main>
}
const root = createRoot(document.getElementById('root')!)
root.render(<I18nextProvider i18n={localization}>
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })}>
    <ApiClientProvider client={{ get: async () => [], post: async () => [] } as unknown as ApiClient}>
      <Fixture />
    </ApiClientProvider>
  </QueryClientProvider>
</I18nextProvider>)
Object.assign(window, { siteAgentEditorFixture: { tools, retirements: () => retirements,
  editorDiagnostic: (markdown?: string) => documentEditor && !documentEditor.isDestroyed ? {
    parsed: markdown ? knowledgeMarkdownDocument(documentEditor, markdown) : null,
    current: documentEditor.getJSON(),
  } : null,
  unmount: () => root.unmount(), dispose: () => tools.dispose() } })
