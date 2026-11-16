import { requireNativeModule } from 'expo-modules-core'

/**
 * One closed segment of a continuous app recording: 16 kHz mono signed 16-bit
 * little-endian PCM, base64, at most 30 s. The native recorder closes a segment
 * at 30 s, or at 15 s or more once 0.5 s (8000 samples) has stayed below 0.01 of
 * full scale — the rule Notes uses. `index` counts from 0 per recording.
 * Every segment of a recording is emitted, in order, before `stopRecording`
 * resolves; none is emitted after `cancelRecording`.
 */
export type RecordingSegment = { audioBase64: string; index: number }

const native = requireNativeModule<{
  request(action: string, value: string, session: string): Promise<string>
  /** Starts one continuous recording; it runs until stopped, cancelled or an hour has been captured. */
  startRecording(): Promise<void>
  /** Ends the recording and returns the open (last) segment as base64 PCM; empty when nothing is left. */
  stopRecording(): Promise<string>
  cancelRecording(): Promise<void>
  copy(text: string): Promise<void>
  /** Android only: the process-wide engine shared with the keyboard. One call takes at most 55 s. */
  engineLoad(): Promise<void>
  engineTranscribe(audioBase64: string): Promise<string>
  engineRelease(): Promise<void>
  keyboardSessionStart(): Promise<void>
  keyboardSessionStop(): Promise<void>
  keyboardSessionStatus(): Promise<string>
  keyboardTranscribed(id: string, text: string, failed: boolean): Promise<void>
  addListener(event: 'keyboardAudio', listener: (audio: { id: string; audioBase64: string }) => void): { remove(): void }
  addListener(event: 'keyboardAudioCancelled', listener: (audio: { id: string; timedOut: boolean }) => void): { remove(): void }
  addListener(event: 'keyboardSessionEnded', listener: () => void): { remove(): void }
  addListener(event: 'recordingInterrupted', listener: () => void): { remove(): void }
  addListener(event: 'recordingSegment', listener: (segment: RecordingSegment) => void): { remove(): void }
  /**
   * An hour (3600 s) has been captured: native has stopped capturing, keeps the
   * open segment and waits for `stopRecording`, which the app calls as if the
   * person pressed Stop.
   */
  addListener(event: 'recordingLimit', listener: () => void): { remove(): void }
  keyboardPending(): Promise<string | null>
  keyboardClaim(id: string): Promise<boolean>
  keyboardFinish(id: string, text: string): Promise<boolean>
  keyboardRetry(id: string): Promise<void>
  keyboardCancel(id: string): Promise<void>
}>('NessieDictation')
export const dictationCore = async (action: string, value = '', session = ''): Promise<unknown> =>
  JSON.parse(await native.request(action, value, session)) as unknown
export const dictationMicrophone = native
