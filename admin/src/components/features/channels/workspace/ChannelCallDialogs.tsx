import type { CallRecord, ChannelRecord } from '../../../../lib/api-client'
import type { VoiceCallState } from '../../../../facades/voice/voice-call-client'
import { CallerCallDialog, StartCallFailureDialog } from '../CallerCallDialog'
import VoiceCallDialog from '../VoiceCallDialog'

/** What the page hands the overlay layer to render a live voice call. */
export type VoiceCallOverlay = {
  onClose: () => void
  onEnd: () => void
  onRetry: () => void
  onToggleMute: () => void
  open: boolean
  state: VoiceCallState
}

interface ChannelCallDialogsProps {
  activeCall: CallRecord | null | undefined
  activeChannel: ChannelRecord | null
  callerCallActionError: unknown
  callerCallActionPending: boolean
  callerDialogCall: CallRecord | null
  canManageCallSettings: boolean
  startCallFailureCode: string | undefined
  voiceCall: VoiceCallOverlay
  onCloseCallerDialog: () => void
  onCloseStartCallFailure: () => void
  onFinishCall: () => void
}

// The three dialogs a call raises over a conversation — the caller's controls,
// the live voice call and a refused start — grouped as the info drawers are,
// so the overlay layer loads and mounts them as one surface.
export const ChannelCallDialogs = ({
  activeCall,
  activeChannel,
  callerCallActionError,
  callerCallActionPending,
  callerDialogCall,
  canManageCallSettings,
  startCallFailureCode,
  voiceCall,
  onCloseCallerDialog,
  onCloseStartCallFailure,
  onFinishCall,
}: ChannelCallDialogsProps) => (
  <>
    {callerDialogCall && activeChannel ? (
      <CallerCallDialog
        actionError={callerCallActionError}
        actionPending={callerCallActionPending}
        canManageCallSettings={canManageCallSettings}
        call={callerDialogCall}
        channelLabel={activeChannel.label}
        onCancel={onFinishCall}
        onClose={onCloseCallerDialog}
        onEnd={onFinishCall}
      />
    ) : null}

    <VoiceCallDialog
      onClose={voiceCall.onClose}
      onEnd={voiceCall.onEnd}
      onRetry={voiceCall.onRetry}
      onToggleMute={voiceCall.onToggleMute}
      open={voiceCall.open}
      state={voiceCall.state}
    />

    <StartCallFailureDialog
      code={startCallFailureCode}
      existingCall={activeCall}
      onClose={onCloseStartCallFailure}
      open={Boolean(startCallFailureCode)}
    />
  </>
)
