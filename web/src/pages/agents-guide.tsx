import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { agentMedia, Narrow, RichItems, RichSteps } from './agent-docs'
import { DocFigure } from './doc-media'
import { GuideSection } from './guide-section'

// /docs/agents: setting up an agent — the kinds there are, creating one with
// the Agent Designer or by hand, its page and tabs, instructions, access,
// portrait styles, email, telephone voice, model (levels, Thinking, where models
// run and who can choose a level), sharing and ownership, memories, specialists,
// hiring and publishing agents, skills, to-dos, one-to-one chats, the memory
// service, agent mail, the phone apps, supervision and deleting an agent.
// Conversations, approvals and stopping a run are
// /docs/agent-conversations; schedules and triggers /docs/agent-automations.
// Labels in bold are the admin's own (admin/src/i18n/locales/en-GB).

const tags = linkTags({
  assistant: '/docs/personal-assistant',
  attention: '/docs/agents#needs-attention',
  automations: '/docs/agent-automations',
  browsers: '/docs/browsers',
  computers: '/docs/executors',
  connectAgents: '/docs/connect#change-agents',
  conversations: '/docs/agent-conversations',
  crm: '/crm#phone',
  hire: '/docs/agents#hire',
  residency: '/docs/agents#where-models-run',
  levelAccess: '/docs/agents#level-access',
  thinking: '/docs/agents#thinking',
  localModels: '/docs/local-models',
  store: '/docs/agents#agent-store',
  supervision: '/docs/people#supervised-members',
  memberRules: '/docs/people#guidance-hours-and-agents',
})

export const AgentsGuidePage = () => {
  const copy = useCopy('agentsGuide')
  return (
    <>
      <p>{copy.intro}</p>

      <h2 id="where">{copy.where.title}</h2>
      <RichItems items={copy.where.items} />

      <h2 id="kinds">{copy.kinds.title}</h2>
      <RichItems items={copy.kinds.items} tags={tags} />
      <p>{copy.kinds.builtInIntro}</p>
      <RichItems items={copy.kinds.builtIn} />
      <p><Rich tags={tags} text={copy.kinds.hire} /></p>

      <h2 id="create">{copy.designer.title}</h2>
      <p>{copy.designer.intro}</p>
      <RichSteps items={copy.designer.steps} />
      <DocFigure alt={copy.designer.figureAlt} caption={copy.designer.figureCaption} {...agentMedia.create} />
      <p><Rich text={copy.designer.continue} /></p>
      <Narrow width={agentMedia.createPhone.width}>
        <DocFigure alt={copy.designer.phoneAlt} {...agentMedia.createPhone} />
      </Narrow>

      <h3 id="create-advanced">{copy.advanced.title}</h3>
      <RichSteps items={copy.advanced.steps} />
      <p>{copy.advanced.note}</p>

      <h2 id="hire">{copy.hire.title}</h2>
      <p><Rich text={copy.hire.intro} /></p>
      <RichSteps items={copy.hire.steps} />
      <p><Rich text={copy.hire.doorway} /></p>
      <p><Rich text={copy.hire.rowsIntro} /></p>
      <RichItems items={copy.hire.rows} />
      <p><Rich text={copy.hire.rowsAfter} /></p>
      <RichItems items={copy.hire.notes} />

      <h3 id="advertising-agent">Advertising Agent</h3>
      <p><Rich text={copy.hire.advertising} /></p>
      <RichSteps items={copy.hire.advertisingSteps} />
      <p>{copy.hire.advertisingTermsIntro}</p>
      <RichItems items={copy.hire.advertisingTerms} />
      <RichItems items={copy.hire.advertisingNotes} />

      <h3 id="hire-access">{copy.hire.access.title}</h3>
      <p><Rich text={copy.hire.access.intro} /></p>
      <RichItems items={copy.hire.access.items} />
      <p>{copy.hire.access.note}</p>

      <h2 id="agent-store">{copy.store.title}</h2>
      <p>{copy.store.intro}</p>

      <h3 id="install-agent">{copy.store.install.title}</h3>
      <RichSteps items={copy.store.install.steps} />
      <p><Rich text={copy.store.install.recovery} /></p>
      <DocFigure
        alt={copy.store.install.figureAlt}
        caption={copy.store.install.figureCaption}
        {...agentMedia.storeChecks}
      />
      <p><Rich text={copy.store.install.after} /></p>

      <h3 id="publish-agent">{copy.store.publish.title}</h3>
      <RichSteps items={copy.store.publish.steps} />
      <p><Rich text={copy.store.publish.after} /></p>

      <h2 id="agent-page">{copy.page.title}</h2>
      <p>{copy.page.intro}</p>
      <DocFigure alt={copy.page.figureAlt} caption={copy.page.figureCaption} {...agentMedia.page} />
      <RichItems items={copy.page.items} tags={tags} />
      <p><Rich text={copy.page.header} /></p>
      <p>{copy.page.portrait}</p>
      <h3 id="design-assistant">{copy.page.assistantTitle}</h3>
      <p><Rich text={copy.page.assistant} /></p>

      <GuideSection copy={copy.needsAttention} id="needs-attention" level={3} tags={tags} />

      <h2 id="portraits">{copy.portraits.title}</h2>
      <p>{copy.portraits.intro}</p>
      <RichSteps items={copy.portraits.steps} />
      <RichItems items={copy.portraits.styles} />
      <RichItems items={copy.portraits.notes} />

      <h2 id="instructions">{copy.instructions.title}</h2>
      <RichItems items={copy.instructions.items} />

      <h2 id="skills">{copy.skills.title}</h2>
      <p><Rich text={copy.skills.intro} /></p>
      <RichItems items={copy.skills.items} />
      <p>{copy.skills.note}</p>
      <p>{copy.skills.publish}</p>

      <GuideSection copy={copy.todos} id="todos" />
      <GuideSection copy={copy.todoRun} id="run-a-to-do" level={3} />
      <GuideSection copy={copy.todoTemplates} id="to-do-templates" level={3} />

      <h2 id="access">{copy.access.title}</h2>
      <p><Rich text={copy.access.intro} /></p>
      <DocFigure alt={copy.access.figureAlt} caption={copy.access.figureCaption} {...agentMedia.access} />
      <RichItems items={copy.access.items} tags={tags} />
      <p><Rich text={copy.access.check} /></p>
      <p>{copy.access.protected}</p>
      <p id="public-research-tools">{copy.access.publicResearch}</p>

      <GuideSection copy={copy.clientsChannels} id="clients-channels" level={3} />

      <h3 id="email">{copy.email.title}</h3>
      <RichSteps items={copy.email.steps} />
      <p><Rich text={copy.email.note} /></p>

      <GuideSection copy={copy.agentMail} id="read-agent-mail" level={3} />
      <GuideSection copy={copy.agentMailReasons} id="held-messages" level={3} />

      <h3 id="phone">{copy.phone.title}</h3>
      <p><Rich tags={tags} text={copy.phone.text} /></p>
      <p><Rich text={copy.phone.recovery} /></p>

      <h2 id="model">{copy.model.title}</h2>
      <RichSteps items={copy.model.steps} tags={tags} />
      <RichItems items={copy.model.notes} tags={tags} />

      <h3 id="thinking">{copy.model.thinking.title}</h3>
      <p>{copy.model.thinking.intro}</p>
      <RichItems items={copy.model.thinking.words} />
      <RichItems items={copy.model.thinking.notes} />

      <GuideSection copy={copy.model.workingContext} id="working-context" level={3} />

      <h3 id="where-models-run">{copy.model.residency.title}</h3>
      <p>{copy.model.residency.intro}</p>
      <RichSteps items={copy.model.residency.steps} />
      <RichItems items={copy.model.residency.words} />
      <RichItems items={copy.model.residency.notes} />

      <h3 id="level-access">{copy.model.levelAccess.title}</h3>
      <p>{copy.model.levelAccess.intro}</p>
      <RichItems items={copy.model.levelAccess.words} />
      <RichSteps items={copy.model.levelAccess.steps} />
      <RichItems items={copy.model.levelAccess.notes} />

      <h3 id="model-on-your-computer">{copy.model.computer.title}</h3>
      <p>{copy.model.computer.intro}</p>
      <p><Rich tags={tags} text={copy.model.computer.before} /></p>
      <RichSteps items={copy.model.computer.steps} />
      <p><Rich text={copy.model.computer.wordsIntro} /></p>
      <RichItems items={copy.model.computer.words} />
      <RichItems items={copy.model.computer.notes} />

      <h2 id="sharing">{copy.sharing.title}</h2>
      <RichItems items={copy.sharing.items} />
      <p><Rich text={copy.sharing.ownershipIntro} /></p>
      <RichItems items={copy.sharing.ownership} />
      <DocFigure alt={copy.sharing.figureAlt} caption={copy.sharing.figureCaption} {...agentMedia.settings} />
      <p><Rich tags={tags} text={copy.sharing.store} /></p>

      <GuideSection copy={copy.memberChats} id="member-chats" level={3} />

      <h3 id="supervised-agent-access">{copy.supervision.title}</h3>
      <RichItems items={copy.supervision.items} tags={tags} />

      <h2 id="memories">{copy.memories.title}</h2>
      <p><Rich text={copy.memories.intro} /></p>
      <DocFigure alt={copy.memories.figureAlt} caption={copy.memories.figureCaption} {...agentMedia.memories} />
      <RichItems items={copy.memories.items} />
      <p>{copy.memories.note}</p>

      <GuideSection copy={copy.memoryService} id="memory-service" level={3} />

      <h2 id="specialists">{copy.specialists.title}</h2>
      <p>{copy.specialists.intro}</p>
      <RichSteps items={copy.specialists.steps} />
      <DocFigure alt={copy.specialists.figureAlt} caption={copy.specialists.figureCaption} {...agentMedia.team} />
      <RichItems items={copy.specialists.notes} />

      <GuideSection copy={copy.phoneApps} id="phone-apps" />

      <h2 id="delete">{copy.delete.title}</h2>
      <p>{copy.delete.mobile}</p>
      <p><Rich text={copy.delete.text} /></p>

      <h2 id="words">{copy.words.title}</h2>
      <RichItems items={copy.words.items} tags={tags} />

      <h2 id="good-to-know">{copy.good.title}</h2>
      <RichItems items={copy.good.items} tags={tags} />
    </>
  )
}
