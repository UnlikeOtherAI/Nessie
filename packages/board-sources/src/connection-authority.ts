import type { BoardSourceAdapter, ConnectionContext } from './adapter.js'

/** Provider operations share the original attempt's absolute admission deadline.
 * Authentication discovery/exchange is separate: it has no delegated connection yet.
 */
export const withBoardSourceAuthority = (adapter: BoardSourceAdapter): BoardSourceAdapter => {
  const guarded = { ...adapter }
  const operations = ['listContainers', 'describeContainer', 'fetchPage', 'fetchItems', 'searchItems',
    'ensureWebhook', 'removeWebhook', 'applyChange', 'fetchAsset', 'uploadAsset', 'createComment', 'updateComment', 'deleteComment'] as const
  for (const name of operations) {
    const operation = adapter[name]
    if (typeof operation !== 'function') continue
    Object.defineProperty(guarded, name, { enumerable: true, value: async (...args: unknown[]) => {
      const context = args[0] as ConnectionContext | undefined
      if (!context?.assertCurrent) throw new Error('Board connection original authority required')
      await context.assertCurrent()
      const result: unknown = await Reflect.apply(operation, adapter, args)
      await context.assertCurrent()
      return result
    } })
  }
  return guarded
}
