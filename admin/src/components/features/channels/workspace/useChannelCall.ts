import { ApiClientError } from '@nessie/client-core'
import { useEffect, useRef, useState } from 'react'
import {
  useActiveCall,
  useCancelCall,
  useEndCall,
  useStartCall,
} from '../../../../facades/calls/hooks'
import { startCallFailureCode as getStartCallFailureCode } from '../../../../facades/calls/call-presentation'
import type { CallRecord, ChannelRecord } from '../../../../lib/api-client'

interface UseChannelCallParams {
  activeChannel: ChannelRecord | null
  callEligible: boolean
}

interface UseChannelCallResult {
  activeCall: CallRecord | null | undefined
  callActionError: unknown
  callActionPending: boolean
  callStarting: boolean
  callerDialogCall: CallRecord | null
  onCallButton: () => void
  onCloseCallerDialog: () => void
  onCloseStartCallFailure: () => void
  onFinishCall: () => void
  startCallFailureCode: string | undefined
}

/**
 * Owns the channel caller path: start a link call, retain the caller dialog
 * for that exact call, and recover a typed start refusal. Incoming-call UI is
 * deliberately app-wide work for slice 4b, not part of this channel seam.
 */
export const useChannelCall = ({
  activeChannel,
  callEligible,
}: UseChannelCallParams): UseChannelCallResult => {
  const activeCallQuery = useActiveCall(activeChannel?.id)
  const activeCall = activeCallQuery.data
  const cancelCall = useCancelCall()
  const endCall = useEndCall()
  const startCall = useStartCall()
  const { reset: resetStartCall } = startCall
  const [callerDialogCallId, setCallerDialogCallId] = useState<string | null>(null)
  const activeChannelIdRef = useRef(activeChannel?.id)
  activeChannelIdRef.current = activeChannel?.id

  useEffect(() => {
    setCallerDialogCallId(null)
    resetStartCall()
  }, [activeChannel?.id, resetStartCall])

  const callerDialogCall =
    callerDialogCallId && activeCall?.id === callerDialogCallId ? activeCall : null

  const onCallButton = () => {
    if (!activeChannel || startCall.isPending) return

    // A refused end or cancel belongs to the previous dialog only.
    endCall.reset()
    cancelCall.reset()
    if (activeCall) {
      setCallerDialogCallId(activeCall.id)
      return
    }
    if (!callEligible) return

    const channelId = activeChannel.id
    startCall.mutate(channelId, {
      onError: () => {
        void activeCallQuery.refetch()
      },
      onSuccess: (call) => {
        if (activeChannelIdRef.current === channelId) {
          setCallerDialogCallId(call.id)
        }
      },
    })
  }

  const onCloseCallerDialog = () => setCallerDialogCallId(null)
  const onCloseStartCallFailure = () => resetStartCall()

  const onFinishCall = () => {
    if (!activeChannel || !callerDialogCall) return
    const { id, status } = callerDialogCall
    if (status !== 'ringing' && status !== 'active') return
    const finish = status === 'ringing' ? cancelCall : endCall
    finish.mutate(id, {
      onSuccess: () => setCallerDialogCallId((open) => open === id ? null : open),
      onError: (error) => {
        if (activeChannelIdRef.current === activeChannel.id && error instanceof ApiClientError
          && (error.status === 404 || error.status === 409)) void activeCallQuery.refetch()
      },
    })
  }

  return {
    activeCall,
    callActionError: callerDialogCall?.status === 'ringing' ? cancelCall.error : endCall.error,
    callActionPending: cancelCall.isPending || endCall.isPending,
    callStarting: startCall.isPending,
    callerDialogCall,
    onCallButton,
    onCloseCallerDialog,
    onCloseStartCallFailure,
    onFinishCall,
    startCallFailureCode: startCall.isError ? getStartCallFailureCode(startCall.error) : undefined,
  }
}
