// Host check of what OpenAI's data channel says and what it does to a call's record (iOS). Needs swiftc.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const voice = here('../../modules/nessie-voice-call/ios/')
const work = mkdtempSync(join(tmpdir(), 'voice-openai-'))
try {
  const executable = join(work, 'voice')
  execFileSync('swiftc', ['-swift-version', '5',
    ...['OpenAiLiveProtocol', 'VoiceTranscriptCollector', 'VoiceModels'].map(name => join(voice, `${name}.swift`)),
    here('main.swift'), '-o', executable], { stdio: 'inherit' })
  execFileSync(executable, { stdio: 'inherit' })
} finally {
  rmSync(work, { recursive: true, force: true })
}
