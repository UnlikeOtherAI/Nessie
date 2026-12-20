import { DictationSegments, joinTranscripts } from '../../../native/dictation/transcription'
import { AppState, DeviceEventEmitter, Platform } from 'react-native'
import { listenForKeyboardRecognition } from './keyboard-recognition'
import { DictationRecognition } from './dictation-recognition'
import { dictationCore, dictationMicrophone } from '../../modules/nessie-dictation'
import { totalMemory, supportedCpuArchitectures } from 'expo-device'
import { Directory, File, Paths } from 'expo-file-system'
import { downloadModelFiles, resumedBytes } from './dictation-download'
import { fileStore, verifiedFile } from './dictation-download-store'
import { DictationEngineLifetime } from './dictation-engine-lifetime'
import { createDictationEngine } from './dictation-engine'
import { toByteArray } from 'base64-js'
import { bundledMobileModel, DICTATION_CATALOGUE_URL, fitsMemory, mobileModel, selectMobileModel } from './dictation-catalogue'
import { DICTATION_SEGMENT_MAX_SECONDS, type DictationRequest, type DictationStatus } from '../../../native/dictation/contract'

let model = bundledMobileModel
const directory = new Directory(Paths.document, 'dictation', model.id)
const manifest = new File(directory, 'manifest.json')
const installed = new File(directory, 'installed')
// The person started a download: a relaunch or a return to the app continues it.
const requested = new File(directory, 'requested')
const store = fileStore(directory)
const eligible = fitsMemory(totalMemory ?? 0, model.minimumMemoryBytes)
  && supportedCpuArchitectures?.some((cpu) => ['arm64-v8a', 'arm64', 'x86_64'].includes(cpu)) === true
let status: DictationStatus = {
  phase: eligible ? 'missing' : 'unsupported', downloadedBytes: 0,
  totalBytes: model.files.reduce((sum, file) => sum + file.bytes, 0),
  enabled: false, error: null, serviceUrl: null,
}
let initialization: Promise<void> | null = null
let keyboardSessionActive = false
const engine = new DictationEngineLifetime(
  () => createDictationEngine(directory.uri.replace(/^file:\/\//u, '')),
  Platform.OS === 'ios' ? 90_000 : null,
)
const transcribe = (audio: string) => engine.use((decoder) => decoder.transcribe(audio))
export const releaseDictationEngine = () => engine.release()
const recognition = new DictationRecognition(
  () => { status = { ...status, phase: 'error', error: 'recognition_timeout' } },
  async () => {
    try { await engine.release(); await prepareReady() } catch { fail() }
  },
)
/** One continuous app dictation: segments recognized as they close, one core session at Stop. */
export const localDictationSegments = (recognized?: (text: string) => void) =>
  new DictationSegments(localDictation, 2, recognized)
// Base64 of at most one engine call (55 s of 16 kHz mono 16-bit PCM).
const engineAudio = (audio: string) => {
  if (!audio || audio.length > Math.ceil(DICTATION_SEGMENT_MAX_SECONDS * 16000 * 2 / 3) * 4) return false
  const bytes = toByteArray(audio)
  return bytes.length > 0 && bytes.length % 2 === 0 && bytes.length <= DICTATION_SEGMENT_MAX_SECONDS * 16000 * 2
}
// The core's transcript cap (ND_TRANSCRIPT_BYTES); a string never has fewer UTF-8 bytes than UTF-16 units.
const DICTATION_TRANSCRIPT_BYTES = 262_144
let segments = 0

const prepareReady = async () => {
  manifest.write(JSON.stringify({ ...model, runtime: 'sherpa-onnx', format: 'onnx' }))
  // Android verifies through the shared keyboard engine. iOS verifies files without loading ONNX.
  if (Platform.OS === 'android') await engine.use(async () => undefined)
  installed.write('1')
  if (requested.exists) requested.delete()
  await dictationCore('ready', 'true')
  const settings = await dictationCore('settings') as { enabled: boolean }
  status = { ...status, phase: 'ready', enabled: settings.enabled,
    downloadedBytes: status.totalBytes, error: null }
}
const fail = () => { status = { ...status, phase: 'error', enabled: false, error: 'runtime' } }
const initialize = async () => {
  if (eligible && !installed.exists && requested.exists) { startDownload(); return }
  if (!eligible || !installed.exists) return
  if (manifest.exists) {
    try {
      if (manifest.size > 100_000) throw new Error('catalogue')
      model = mobileModel(JSON.parse(await manifest.text()))
      status = { ...status, totalBytes: model.files.reduce((sum, file) => sum + file.bytes, 0) }
    } catch { fail(); return }
  }
  // Import the old disabled flag once, then remove it after the durable write.
  const oldFlag = new File(directory, 'disabled')
  if (oldFlag.exists) { await dictationCore('enable', 'false'); oldFlag.delete() }
  status = { ...status, phase: 'checking' }
  try {
    // Android's shared native engine verifies every pinned file itself before loading.
    if (Platform.OS !== 'android') {
      for (const entry of model.files) {
        if (!await verifiedFile(new File(directory, entry.name), entry)) throw new Error('integrity')
      }
    }
    await prepareReady()
  } catch { fail() }
}
const download = async () => {
  try {
    // The published catalogue is shared with desktop. Offline setup can use its bundled snapshot.
    try {
      const response = await fetch(DICTATION_CATALOGUE_URL, { signal: AbortSignal.timeout(8000) })
      if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 4 * 2 ** 20) throw new Error('catalogue')
      const text = await response.text()
      if (text.length > 4 * 2 ** 20) throw new Error('catalogue')
      model = selectMobileModel(JSON.parse(text))
    } catch { /* Retain the validated bundled or installed variant when offline. */ }
    if (!fitsMemory(totalMemory ?? 0, model.minimumMemoryBytes)) throw new Error('unsupported')
    status = { ...status, totalBytes: model.files.reduce((sum, file) => sum + file.bytes, 0) }
    directory.create({ intermediates: true, idempotent: true })
    if (Paths.availableDiskSpace < model.requiredFreeBytes - resumedBytes(model.files, store)) throw new Error('storage')
    await downloadModelFiles(model.files, store, (bytes) => {
      status = { ...status, downloadedBytes: Math.min(bytes, status.totalBytes) }
    })
    status = { ...status, phase: 'checking' }
    retries = 0
    await prepareReady()
  } catch (error) {
    fail()
    if (error instanceof Error && error.message === 'unsupported' && requested.exists) requested.delete()
    // A dropped network keeps every finished chunk; reconnect a few times while the app is open.
    else if (requested.exists && retries < 3 && AppState.currentState === 'active') {
      retries += 1
      setTimeout(() => { if (status.phase === 'error') startDownload() }, 5000 * retries)
    }
  }
}
let retries = 0
/** Starts (or resumes) with the bytes already on disk shown at once. */
function startDownload() {
  status = { ...status, phase: 'downloading', error: null,
    downloadedBytes: Math.min(status.totalBytes, resumedBytes(model.files, store)) }
  void download()
}
// Returning to the app continues a download the person started that stopped meanwhile.
AppState.addEventListener('change', (state) => {
  if (Platform.OS === 'ios' && state === 'background' && !keyboardSessionActive) void engine.release()
  if (state !== 'active' || !eligible || status.phase !== 'error' || installed.exists || !requested.exists) return
  retries = 0
  startDownload()
})

// Module lifetime: closing the host UI must not disconnect a native keyboard recording.
if (Platform.OS === 'ios') listenForKeyboardRecognition(dictationMicrophone, recognition, async (audioBase64) => {
  if (!status.enabled || status.phase !== 'ready') throw new Error('not_ready')
  const bytes = toByteArray(audioBase64)
  if (!bytes.length || bytes.length % 2 || bytes.length > 55 * 16000 * 2) throw new Error('audio')
  return transcribe(audioBase64)
}, (id, text, failed) => dictationMicrophone.keyboardTranscribed(id, text, failed))
const setKeyboardActive = (active: boolean) => {
  keyboardSessionActive = active
  engine.pinKeyboard(active)
  if (!active && AppState.currentState === 'background') void engine.release()
}
if (Platform.OS === 'ios') dictationMicrophone.addListener('keyboardSessionEnded', () => setKeyboardActive(false))
let keyboardActivation = 0
export const stopKeyboardSession = async () => {
  keyboardActivation += 1
  await dictationMicrophone.keyboardSessionStop()
  setKeyboardActive(false)
}
export const startKeyboardSession = async () => {
  const activation = ++keyboardActivation
  initialization ??= initialize()
  await initialization
  if (activation !== keyboardActivation) return
  if (!status.enabled || status.phase !== 'ready' || recognition.busy) throw new Error('not_ready')
  setKeyboardActive(true)
  try {
    await engine.use(async () => undefined)
    if (activation !== keyboardActivation) return
    await dictationMicrophone.keyboardSessionStart()
  } catch (error) {
    if (activation === keyboardActivation) setKeyboardActive(false)
    throw error
  }
}

/** Module lifetime, outside the WebView and every popup/component. */
export const localDictation = async (request: DictationRequest): Promise<unknown> => {
  if (request.action === 'open') { DeviceEventEmitter.emit('nessie:open-dictation'); return {} }
  initialization ??= initialize()
  // Status must remain readable while validation is running.
  if (request.action === 'status') return { ...status }
  await initialization
  if (request.action === 'download') {
    if (recognition.busy) throw new Error('busy')
    if (!eligible) throw new Error('unsupported')
    if (!['ready', 'downloading', 'checking'].includes(status.phase)) {
      directory.create({ intermediates: true, idempotent: true })
      requested.write('1')
      retries = 0
      startDownload()
    }
  } else if (request.action === 'enable') {
    if (status.phase !== 'ready' || typeof request.enabled !== 'boolean') throw new Error('not_ready')
    await dictationCore('enable', String(request.enabled))
    status = { ...status, enabled: request.enabled }
    if (!request.enabled && Platform.OS === 'ios') await engine.release()
  } else if (request.action === 'beginTranscription') {
    if (recognition.busy || !status.enabled || status.phase !== 'ready') throw new Error('not_ready')
    if (!Number.isInteger(request.sampleCount)) throw new Error('audio')
    return dictationCore('begin', String(request.sampleCount))
  } else if (request.action === 'cancelTranscription') {
    if (!request.session) throw new Error('session')
    recognition.cancel(`core:${request.session}`)
    return dictationCore('cancel', '', request.session)
  } else if (request.action === 'transcribeSegment') {
    // One closed segment of a continuous dictation: the engine only, no core session or history.
    if (!status.enabled || status.phase !== 'ready' || recognition.busy) throw new Error('not_ready')
    const audio = request.audioBase64 ?? ''
    if (!engineAudio(audio)) throw new Error('audio')
    return { text: await recognition.run(`segment:${++segments}`, () => transcribe(audio)) }
  } else if (request.action === 'transcribe') {
    if (!status.enabled || status.phase !== 'ready' || recognition.busy) throw new Error('not_ready')
    const audio = request.audioBase64 ?? ''
    const prefix = request.prefix
    if (prefix !== undefined && (typeof prefix !== 'string' || prefix.length > DICTATION_TRANSCRIPT_BYTES)) {
      throw new Error('transcription')
    }
    // With the earlier segments' text, the tail may be empty: everything was already recognized.
    if (!(prefix && audio === '') && !engineAudio(audio)) throw new Error('audio')
    const session = request.session
    if (!session) throw new Error('session')
    const text = audio ? await recognition.run(`core:${session}`, () => transcribe(audio)) : ''
    return dictationCore('complete', prefix === undefined ? text : joinTranscripts([prefix, text]), session)
  } else if (['settings', 'history', 'clearHistory', 'retainHistory'].includes(request.action)) {
    return dictationCore(request.action, String(request.enabled ?? ''))
  } else throw new Error('request')
  return { ...status }
}

export const handleDictationMessage = async (value: unknown, runScript: (script: string) => void) => {
  if (!value || typeof value !== 'object') return
  const message = value as Record<string, unknown>
  if (message.type !== 'nessie:dictation' || typeof message.id !== 'string' || message.id.length > 64) return
  if (!['status', 'download', 'enable', 'beginTranscription', 'cancelTranscription', 'transcribe', 'transcribeSegment', 'settings', 'history', 'clearHistory', 'retainHistory', 'open'].includes(String(message.action))) return
  let result: unknown
  try { result = { id: message.id, value: await localDictation(message as unknown as DictationRequest) } }
  catch { result = { id: message.id, error: 'runtime' } }
  runScript(`window.dispatchEvent(new CustomEvent('nessie:dictation-result', { detail: ${JSON.stringify(result)} }));`)
}

// A relaunch mid-download continues without waiting for the settings screen to ask.
if (eligible && requested.exists && !installed.exists) initialization ??= initialize()
