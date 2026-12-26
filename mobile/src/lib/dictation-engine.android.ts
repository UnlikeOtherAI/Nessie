import { dictationMicrophone } from '../../modules/nessie-dictation'
import type { DictationEngine } from './dictation-engine'

export type { DictationEngine }

/**
 * Android uses the module's process-wide native engine directly, without bundling
 * react-native-sherpa-onnx JS or eagerly mapping native libraries until dictation runs.
 */
export const createDictationEngine = async (_directory: string): Promise<DictationEngine> => {
  await dictationMicrophone.engineLoad()
  return {
    transcribe: (audioBase64) => dictationMicrophone.engineTranscribe(audioBase64),
    destroy: () => dictationMicrophone.engineEvict
      ? dictationMicrophone.engineEvict()
      : dictationMicrophone.engineRelease(),
  }
}
