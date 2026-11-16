import type { DictationRecognition } from './dictation-recognition'

type Events = {
  addListener(event: 'keyboardAudio', listener: (audio: { id: string; audioBase64: string }) => void): { remove(): void }
  addListener(event: 'keyboardAudioCancelled', listener: (audio: { id: string; timedOut: boolean }) => void): { remove(): void }
}

/** Native owns the deadline and persistence; JavaScript owns the decoder admission. */
export const listenForKeyboardRecognition = (
  events: Events, recognition: DictationRecognition, recognize: (audio: string) => Promise<string>,
  complete: (id: string, text: string, failed: boolean) => Promise<void>,
) => {
  const audio = events.addListener('keyboardAudio', ({ id, audioBase64 }) => {
    void recognition.run(`keyboard:${id}`, () => recognize(audioBase64))
      .then((text) => complete(id, text, false), () => complete(id, '', true)).catch(() => undefined)
  })
  const cancelled = events.addListener('keyboardAudioCancelled', ({ id, timedOut }) => {
    recognition.cancel(`keyboard:${id}`, timedOut)
  })
  return () => { audio.remove(); cancelled.remove() }
}
