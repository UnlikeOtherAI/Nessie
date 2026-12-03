import { Fragment, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExecutorSessionMessage, ExecutorTranscriptEvent } from '@nessie/schemas'
import { MessageMarkdown } from '../../shared/MessageMarkdown'

type Entry = ExecutorTranscriptEvent['entry']
type TextEntry = Extract<Entry, { text: string }>

/** Replacement updates retain their position. Continuations preserve whitespace and long tool output. */
export const projectTranscript = (events: readonly ExecutorTranscriptEvent[]) => {
  const entries = new Map<string | number, Entry>()
  for (const { seq, entry } of events) {
    if (!('id' in entry)) {
      entries.set(seq, entry)
      continue
    }
    const previous = entries.get(entry.id) as TextEntry | undefined
    const text = entry.mode === 'append' && previous ? previous.text + entry.text : entry.text
    entries.set(entry.id, { ...entry, text })
  }
  return [...entries]
}

const SessionText = ({ text }: { text: string }) =>
  <MessageMarkdown allowRemoteImages={false} renderInlineText={(value) => value}>{text}</MessageMarkdown>

const TranscriptDetail = ({ name, text }: { name: string; text: string }) => (
  <details className="min-w-0 text-sm">
    <summary className="min-h-11 cursor-pointer py-3 text-[color:var(--tx2)]">{name}</summary>
    <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs">{text}</pre>
  </details>
)

export const ExecutorTranscript = ({
  events, legacy,
}: { events?: readonly ExecutorTranscriptEvent[]; legacy: readonly ExecutorSessionMessage[] }) => {
  const { t } = useTranslation('dev')
  const entries = useMemo(() => events ? projectTranscript(events) : null, [events])
  const role = (value: string) =>
    <p className="mb-1 text-xs font-semibold text-[color:var(--tx2)]">{t(`chat.role.${value}`)}</p>
  return <ol className="grid min-w-0 gap-5">
    {entries ? entries.map(([key, entry]) => <li className="min-w-0 break-words" key={key}>
      {entry.kind === 'message' ? <>{role(entry.role)}<SessionText text={entry.text} /></>
        : entry.kind === 'turn_started' || entry.kind === 'turn_ended'
          ? <p className="text-xs text-[color:var(--tx3)]">{t(`chat.transcript.${entry.kind}`, { turn: entry.turn })}</p>
          : <TranscriptDetail text={entry.text} name={entry.name
            ? `${t(`chat.part.${entry.kind}`)} · ${entry.name}` : t(`chat.part.${entry.kind}`)} />}
    </li>) : legacy.map(entry => <li className="min-w-0 break-words" key={entry.id}>
      {role(entry.role)}
      {entry.parts.map((part, index) => <Fragment key={index}>{part.kind === 'text'
        ? <SessionText text={part.text} />
        : <TranscriptDetail text={part.text} name={part.name
          ? t('chat.tool', { name: part.name }) : t(`chat.part.${part.kind}`)} />}</Fragment>)}
    </li>)}
  </ol>
}
