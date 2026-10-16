/** Active operations and presentations only; no call-id history or permission cache. */
export const createCallPresentationReceipts = () => {
  const active = new Set<{ callId: string; current: boolean; version: number }>()
  let version = 0
  const capture = (callId: string) => {
    const receipt = { callId, current: true, version: ++version }
    active.add(receipt)
    return {
      callId,
      isCurrent: () => receipt.current,
      release: () => { receipt.current = false; active.delete(receipt) },
    }
  }
  const retire = (callId?: string, throughVersion = version) => {
    for (const receipt of active) if (receipt.version <= throughVersion
      && (callId === undefined || receipt.callId === callId)) {
      receipt.current = false
      active.delete(receipt)
    }
  }
  return { capture, retire, version: () => version }
}
export type CallPresentationReceipt = ReturnType<ReturnType<typeof createCallPresentationReceipts>['capture']>
