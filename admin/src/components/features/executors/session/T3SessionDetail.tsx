import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import * as Option from 'effect/Option'
import type { useSessionDetail } from '../../../../facades/executors/t3-session/use-detail'
import { useT3Thread } from '../../../../facades/executors/t3-session/use-thread'
import { useT3ThreadPageTools } from '../../../../facades/executors/t3-session/use-page-tools'
import { Notice } from '../../../primitives/Notice'
import { T3SessionHistory } from './T3SessionHistory'

/** Shared source detail; a connectable grant does not establish an original live thread. */
export const T3SessionDetail = ({ detail }: { detail: ReturnType<typeof useSessionDetail> }) => {
  const { t } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const { t: executors } = useTranslation('executors')
  const thread = useT3Thread(detail)
  const port = thread?.port
  const toolRoot = useRef<HTMLElement>(null)
  useT3ThreadPageTools(toolRoot, port)
  const resolution = detail.result
  if (!resolution || resolution.state === 'native') return null
  const reason = resolution.state === 'unavailable' ? resolution.reason : thread?.unavailable
  const state = port?.state
  const projection = state ? Option.getOrNull(state.data) : null
  const failed = thread?.failed || (state && Option.isSome(state.error))
  const retry = <button className="admin-button admin-button-secondary min-h-11 justify-self-start"
    type="button" onClick={detail.retry}>
      {common('retry')}
    </button>
  return <section ref={toolRoot} className="grid min-w-0 gap-3" data-session-source="t3"
    data-session-state={reason ?? (failed ? 'failed' : state?.status ?? 'connecting')}>
    {reason ? <><Notice tone="warning" role="status">{t(`detail.unavailable.${reason}`)}</Notice>{retry}</>
      : <>
        {!failed ? <p role="status">{t(`detail.state.${state?.status ?? 'synchronizing'}`)}</p> : null}
        {failed ? <><Notice tone="danger" role="alert">{executors('session.error')}</Notice>{retry}</> : null}
        {projection && port ? <>
          <h2 className="break-words text-base font-semibold">{projection.thread.title}</h2>
          <T3SessionHistory key={port.scopeKey} source={port.identity}
            projection={projection} history={port.state.history}
            loading={port.state.history.loading}
            failed={port.state.history.error !== null || thread?.historyFailed === true}
            loadEarlier={() => { void port.loadEarlier().catch(() => undefined) }} readItem={port.readItem}
            loadWork={async (anchor) => { await port.loadEarlier(undefined, anchor) }}
            itemReadThreadId={port.identity.threadId} />
          <p className="text-sm text-[color:var(--tx2)]">{t('detail.readOnly')}</p>
        </> : null}
      </>}
  </section>
}
