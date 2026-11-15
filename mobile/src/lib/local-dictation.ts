import { transcribeWithCancellation } from '../../../native/dictation/transcription'
import { AppState, DeviceEventEmitter, Platform } from 'react-native'
import { listenForKeyboardRecognition } from './keyboard-recognition'
import { DictationRecognition } from './dictation-recognition'
import { dictationCore, dictationMicrophone } from '../../modules/nessie-dictation'
import { totalMemory, supportedCpuArchitectures } from 'expo-device'
import { Directory, File, Paths } from 'expo-file-system'
import { downloadModelFiles, resumedBytes } from './dictation-download'
import { fileStore, verifiedFile } from './dictation-download-store'
import { createSTT, type SttEngine } from 'react-native-sherpa-onnx/stt'
import { toByteArray } from 'base64-js'
import { bundledMobileModel, DICTATION_CATALOGUE_URL, fitsMemory, mobileModel, selectMobileModel } from './dictation-catalogue'
import type { DictationRequest, DictationStatus } from '../../../native/dictation/contract'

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
let engine: SttEngine | null = null
let initialization: Promise<void> | null = null
const recognition = new DictationRecognition(
  () => { status = { ...status, phase: 'error', error: 'recognition_timeout' } },
  async () => {
    const previous = engine; engine = null
    try { await previous?.destroy(); await load() } catch { fail() }
  },
)
export const transcribeLocalDictation = (audio: string, signal: AbortSignal) =>
  transcribeWithCancellation(localDictation, audio, signal)

const load = async () => {
  manifest.write(JSON.stringify({ ...model, runtime: 'sherpa-onnx', format: 'onnx' }))
  engine = await createSTT({
    modelPath: { type: 'file', path: directory.uri.replace(/^file:\/\//u, '') },
    modelType: 'nemo_transducer', preferInt8: true, numThreads: 2, provider: 'cpu', debug: false,
  })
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
    for (const entry of model.files) {
      if (!await verifiedFile(new File(directory, entry.name), entry)) throw new Error('integrity')
    }
    await load()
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
    await load()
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
  if (state !== 'active' || !eligible || status.phase !== 'error' || installed.exists || !requested.exists) return
  retries = 0
  startDownload()
})

// Module lifetime: closing the host UI must not disconnect a native keyboard recording.
if (Platform.OS === 'ios') listenForKeyboardRecognition(dictationMicrophone, recognition, async (audioBase64) => {
  if (!status.enabled || !engine) throw new Error('not_ready')
  const bytes = toByteArray(audioBase64)
  if (!bytes.length || bytes.length % 2 || bytes.length > 55 * 16000 * 2) throw new Error('audio')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const samples = Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true) / 32768)
  return (await engine.transcribeSamples(samples, 16000)).text
}, (id, text, failed) => dictationMicrophone.keyboardTranscribed(id, text, failed))
let keyboardActivation = 0
export const stopKeyboardSession = async () => {
  keyboardActivation += 1
  await dictationMicrophone.keyboardSessionStop()
}
export const startKeyboardSession = async () => {
  const activation = ++keyboardActivation
  initialization ??= initialize()
  await initialization
  if (activation !== keyboardActivation) return
  if (!status.enabled || !engine || recognition.busy) throw new Error('not_ready')
  await dictationMicrophone.keyboardSessionStart()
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
  } else if (request.action === 'beginTranscription') {
    if (recognition.busy || !status.enabled || !engine) throw new Error('not_ready')
    if (!Number.isInteger(request.sampleCount)) throw new Error('audio')
    return dictationCore('begin', String(request.sampleCount))
  } else if (request.action === 'cancelTranscription') {
    if (!request.session) throw new Error('session')
    recognition.cancel(`core:${request.session}`)
    return dictationCore('cancel', '', request.session)
  } else if (request.action === 'transcribe') {
    if (!status.enabled || !engine || recognition.busy) throw new Error('not_ready')
    const audio = request.audioBase64
    if (!audio || audio.length > 2_346_668) throw new Error('audio')
    const bytes = toByteArray(audio)
    if (!bytes.length || bytes.length % 2 || bytes.length > 55 * 16000 * 2) throw new Error('audio')
    const recognizer = engine
    const session = request.session
    if (!session) throw new Error('session')
    const text = await recognition.run(`core:${session}`, async () => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const samples = Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true) / 32768)
      return (await recognizer.transcribeSamples(samples, 16000)).text
    })
    return dictationCore('complete', text, session)
  } else if (['settings', 'history', 'clearHistory', 'retainHistory'].includes(request.action)) {
    return dictationCore(request.action, String(request.enabled ?? ''))
  } else throw new Error('request')
  return { ...status }
}

export const handleDictationMessage = async (value: unknown, runScript: (script: string) => void) => {
  if (!value || typeof value !== 'object') return
  const message = value as Record<string, unknown>
  if (message.type !== 'nessie:dictation' || typeof message.id !== 'string' || message.id.length > 64) return
  if (!['status', 'download', 'enable', 'beginTranscription', 'cancelTranscription', 'transcribe', 'settings', 'history', 'clearHistory', 'retainHistory', 'open'].includes(String(message.action))) return
  let result: unknown
  try { result = { id: message.id, value: await localDictation(message as unknown as DictationRequest) } }
  catch { result = { id: message.id, error: 'runtime' } }
  runScript(`window.dispatchEvent(new CustomEvent('nessie:dictation-result', { detail: ${JSON.stringify(result)} }));`)
}

// A relaunch mid-download continues without waiting for the settings screen to ask.
if (eligible && requested.exists && !installed.exists) initialization ??= initialize()
