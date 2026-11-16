/** Loaded when a recording starts, so continuous dictation stays out of the admin's initial bundle. */
import { DictationSegments } from '../../../../../native/dictation/transcription'
import { CloudDictationSegments } from '../../../facades/voice/cloud-dictation'
import { localDictationRequest } from '../../../facades/voice/local-dictation'

export { VoiceSegmenter } from './voice-dictation-segmenter'

export const createDictationSession = (
  local: boolean,
  recognizeInCloud: ConstructorParameters<typeof CloudDictationSegments>[0],
) => local ? new DictationSegments(localDictationRequest) : new CloudDictationSegments(recognizeInCloud)
