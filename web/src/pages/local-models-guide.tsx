import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideFigure, GuideSection } from './guide-section'
import { localModelsMedia } from './local-models-media'

// /docs/local-models: running an agent's answers on AI from a computer of
// yours through Nessie Computer — a Codex or Claude Code plan (the model still
// runs in OpenAI's or Anthropic's cloud) or a model you host with Ollama or any
// OpenAI-compatible server, on that computer or on the local network. Checked
// against executor/docs/local-ai-connections.md (the AI tab and the accepted
// network addresses), docs/standards/local-ollama-agents.md (owner-only
// choice, team sharing, no fallback) and the admin's en-GB labels.

const tags = linkTags({
  agents: '/docs/agents#model-on-your-computer',
  setup: '/docs/executor-setup',
  dictation: '/docs/local-models#local-english-dictation',
  desktop: '/docs/desktop-app',
})

export const LocalModelsGuidePage = () => {
  const copy = useCopy('localModelsGuide')
  return (
    <>
      <GuideSection copy={copy.purpose} id="what-it-is-for" tags={tags} />
      <GuideSection copy={copy.kinds} id="two-different-things" tags={tags} />
      <GuideSection copy={copy.where} id="where-to-find-it" tags={tags} />
      <GuideSection copy={copy.before} id="before-you-start" tags={tags} />
      <GuideSection copy={copy.allow} id="allow" tags={tags} />
      <GuideSection copy={copy.plan} id="codex-and-claude-code" tags={tags}>
        <GuideFigure copy={copy.plan.figure} picture={localModelsMedia.aiTab} />
      </GuideSection>
      <GuideSection copy={copy.chatgpt} id="chatgpt-plans" tags={tags} />
      <GuideSection copy={copy.server} id="add-a-model-server" tags={tags}>
        <GuideFigure copy={copy.server.figure} picture={localModelsMedia.server} />
      </GuideSection>
      <GuideSection copy={copy.network} id="local-network" tags={tags} />
      <GuideSection copy={copy.choose} id="choose-it-for-an-agent" tags={tags} />
      <GuideSection copy={copy.check} id="check-that-it-works" tags={tags} />
      <GuideSection copy={copy.share} id="share-with-your-team" tags={tags} />
      <GuideSection copy={copy.pause} id="pause-local-models" tags={tags}>
        <pre><code>nessie-computer local-inference confirm-stopped --confirm-ollama-stopped</code></pre>
      </GuideSection>
      <GuideSection copy={copy.words} id="what-the-words-mean" tags={tags} />
      <GuideSection copy={copy.dictation} id="local-english-dictation" tags={tags} />
      <GuideSection copy={copy.desktopDictation} id="desktop-dictation" tags={tags}>
        <pre><code>{`POST http://127.0.0.1:17861/v1/audio/transcriptions
Authorization: Bearer <TOKEN>
Content-Type: application/json

{"audioBase64":"<PCM_S16LE_MONO_16000HZ_MAX_55S_BASE64>"}

200 OK
{"text":"…"}`}</code></pre>
        <p>{copy.dictationAppearance}</p>
      </GuideSection>
      <GuideSection copy={copy.dictationLibrary} id="dictation-notes-dictionary-models" tags={tags} />
      <GuideSection copy={copy.phoneKeyboard} id="phone-keyboard" tags={tags} />
      <GuideSection copy={copy.computerKeyboard} id="phone-computer-keyboard" tags={tags} />
      <GuideSection copy={copy.computerKeyboardAndroid} id="computer-keyboard-android" level={3} tags={tags} />
      <GuideSection copy={copy.computerKeyboardIphone} id="computer-keyboard-iphone" level={3} tags={tags} />
      <GuideSection copy={copy.good} id="good-to-know" tags={tags} />
    </>
  )
}
