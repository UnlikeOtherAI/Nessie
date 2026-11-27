import type { HumanAuthorityAdmission } from '@nessie/runtime'

/** Fixture timing only. Never retain request bodies, database parameters, identity or credential values. */
export function financeMcpAuthorityDiagnostics() {
  const deadlines = new WeakMap<object, number>()
  const history: string[] = []
  let preparations = 0
  let consumptions = 0
  const add = (stage: string, status: string, elapsed: number, remaining: number | null, site?: string) => {
    if (history.length === 12) history.shift()
    history.push([stage, status, elapsed + 'ms', ...(remaining === null ? [] : ['lease ' + remaining + 'ms']),
      ...(site ? [site] : [])].join(' '))
  }
  const locations = (stack: string | undefined) => stack?.match(
    /(?:finance-native-[a-z-]+|finance-draft[a-z-]*|finance-clients|finance-access)[/\\a-z-]*\.ts:\d+[:\d]*/g,
  )?.slice(0, 3).join(' > ')

  return {
    instrument(admission: HumanAuthorityAdmission) {
      const prepare = admission.prepare
      const consume = admission.consume
      admission.prepare = async (scope, options) => {
        const begin = Date.now()
        const result = await prepare(scope, options)
        const end = Date.now()
        preparations++
        const deadline = result.decision.status === 'allowed' ? result.decision.recheckBy?.getTime() : undefined
        if (result.receipt && deadline !== undefined) deadlines.set(result.receipt, deadline)
        add('prepare', result.decision.status, end - begin, deadline === undefined ? null : deadline - end)
        return result
      }
      admission.consume = async (db, scope, receipt) => {
        const begin = Date.now()
        const site = locations(new Error().stack)
        const result = await consume(db, scope, receipt)
        const end = Date.now()
        consumptions++
        const deadline = deadlines.get(receipt)
        if (result.status !== 'allowed' || end - begin > 500)
          add('consume', result.status, end - begin, deadline === undefined ? null : deadline - end, site)
        return result
      }
    },
    async observe<T>(stage: string, work: () => Promise<T>) {
      const start = Date.now()
      try { return await work() }
      catch (error) {
        add(stage, 'threw', Date.now() - start, null, locations(error instanceof Error ? error.stack : undefined))
        throw error
      }
    },
    reset() { history.length = 0; preparations = 0; consumptions = 0 },
    read: () => ({ preparations, consumptions, history: history.slice() }),
  }
}
