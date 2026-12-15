import { Platform } from 'react-native'
import { createSTT } from 'react-native-sherpa-onnx/stt'
import { toByteArray } from 'base64-js'
import { dictationMicrophone } from '../../modules/nessie-dictation'

/** One recognizer over validated 16 kHz mono PCM, as base64 little-endian 16-bit samples. */
export type DictationEngine = {
  transcribe(audioBase64: string): Promise<string>
  destroy(): Promise<void>
}

const samples = (audioBase64: string): number[] => {
  const bytes = toByteArray(audioBase64)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true) / 32768)
}

/**
 * Android uses the module's process-wide native engine, which the keyboard
 * shares, so the app and keyboard never hold two copies of the model. That
 * engine verifies every pinned file before it loads. iOS keeps the
 * react-native-sherpa-onnx engine in the app; its keyboard never loads one.
 */
export const createDictationEngine = async (directory: string): Promise<DictationEngine> => {
  if (Platform.OS === 'android') {
    await dictationMicrophone.engineLoad()
    return {
      transcribe: (audioBase64) => dictationMicrophone.engineTranscribe(audioBase64),
      destroy: () => dictationMicrophone.engineRelease(),
    }
  }
  const engine = await createSTT({
    modelPath: { type: 'file', path: directory },
    modelType: 'nemo_transducer', preferInt8: true, numThreads: 2, provider: 'cpu', debug: false,
  })
  return {
    transcribe: async (audioBase64) => (await engine.transcribeSamples(samples(audioBase64), 16000)).text,
    destroy: () => engine.destroy(),
  }
}
