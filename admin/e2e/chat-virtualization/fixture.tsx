import { Fragment, Profiler, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { VirtualTranscript } from '../../src/components/primitives/VirtualTranscript'
import { CollapsibleMessageText } from '../../src/components/features/channels/CollapsibleMessageText'
import { virtualTranscriptFor } from '../../src/lib/virtual-transcript'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

type Message = { id: string; content: string }
const message = (index: number): Message => ({ id: `message-${index}`, content:
  `Message ${index}. ` + 'The conversation keeps its place while new replies arrive. '.repeat(index % 5 + 1) })
const count = Number(new URLSearchParams(location.search).get('count') ?? 2000)
const renderDurations: number[] = []
const initial = Array.from({ length: count }, (_, index) => message(index + 100))
const baseline = new URLSearchParams(location.search).has('baseline')
const mail = new URLSearchParams(location.search).has('mail')
const started = performance.now()
const App = ({ initialMessages = initial, renderAll = baseline }: {
  initialMessages?: Message[]; renderAll?: boolean
} = {}) => {
  const [messages, setMessages] = useState(initialMessages)
  const [scope, setScope] = useState('conversation-a')
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [retained, setRetained] = useState<string | null>(null)
  const [tail, setTail] = useState(false)
  const render = (entry: Message, index: number) => <article data-message-id={entry.id}
    className="border-b border-[var(--sep)] px-5 py-3 text-sm" style={{ color: 'var(--tx)' }}>
    <p className="mb-1 font-semibold">{index % 2 ? 'Maren' : 'Ondrej'}</p>
    <CollapsibleMessageText folded={index < messages.length - 1}>
      <p className="whitespace-pre-wrap">{entry.content}</p>
    </CollapsibleMessageText>
    <button className="admin-button admin-button-secondary admin-button-compact mt-2"
      onClick={() => setRetained(retained === entry.id ? null : entry.id)}>Reply</button>
    <input aria-label={`Note ${entry.id}`} className="admin-input ml-2 max-w-32" />
  </article>
  Object.assign(window, { __virtualFixture: {
    tail: setTail,
    trim: (size: number) => setMessages((rows) => rows.slice(0, size)),
    append: () => setMessages((rows) => [...rows, message(Number(rows.at(-1)!.id.slice(8)) + 1)]),
    prepend: () => setMessages((rows) => [...Array.from({ length: 100 }, (_, index) => message(index)), ...rows]),
    stream: () => setMessages((rows) => rows.map((row, index) => index === rows.length - 1
      ? { ...row, content: row.content + '\n' + 'A growing streamed paragraph. '.repeat(50) } : row)),
    grow: (id: string) => setMessages((rows) => rows.map((row) => row.id === id
      ? { ...row, content: row.content + '\n' + 'A long explanation.\n'.repeat(50) } : row)),
    jump: (id: string) => virtualTranscriptFor(scroller)?.scrollToKey(id),
    end: () => virtualTranscriptFor(scroller)?.scrollToEnd(),
    reset: () => { setScope('conversation-b'); setMessages(initialMessages.map((row) => ({ ...row }))) },
    mounted: () => document.querySelectorAll('[data-message-id]').length,
    started, renderDurations,
  } })
  return <main style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: 'var(--main)' }}>
    <header className="border-b border-[var(--sep)] px-5 py-3 font-semibold">Conversation</header>
    <div ref={setScroller} data-testid="history" style={{ overflowY: 'auto', minHeight: 0, flex: 1 }}>
      {renderAll ? messages.map((entry, index) => <Fragment key={entry.id}>{render(entry, index)}</Fragment>) : (
        <VirtualTranscript items={messages} scopeKey={scope} follow={!mail}
        itemKey={(row) => row.id} renderItem={render} retainKeys={[retained]}
          footer={tail ? <div data-testid="live-tail">A live reply <input aria-label="Live reply note" /></div> : undefined} />)}
    </div>
    <footer className="border-t border-[var(--sep)] p-3"><textarea aria-label="Message" className="admin-input w-full" /></footer>
  </main>
}
await initializeLocalization()
const root = createRoot(document.getElementById('root')!)
let epoch = 0
Object.assign(window, { __benchmarkMount: (size: number, renderAll: boolean) => {
  renderDurations.length = 0
  root.render(<Profiler id="transcript" onRender={(_id, _phase, duration) => renderDurations.push(duration)}>
    <App key={++epoch} initialMessages={Array.from({ length: size }, (_, index) => message(index + 100))}
      renderAll={renderAll} />
  </Profiler>)
} })
root.render(
  <Profiler id="transcript" onRender={(_id, _phase, duration) => renderDurations.push(duration)}><App /></Profiler>,
)
