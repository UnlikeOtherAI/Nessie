import { AgentEffortSchema, AgentVisibilitySchema } from '@nessie/schemas'
import { modelPairParameterLine } from './global-agent-model-catalogue.js'
import type { GlobalAgentCatalogueFacts } from './global-agent-catalogue.js'

const bullet = (line: string): string => `- ${line}`

export const avatarLine = (facts: GlobalAgentCatalogueFacts): string => {
  const drawing = facts.writeSurface === 'agent_tools'
    ? 'a portrait is generated automatically at creation, and '
      + 'agent_avatar_generate draws a replacement in a style they name.'
    : 'a portrait is generated automatically at creation; it can be replaced '
      + 'with a generated or uploaded one afterwards.'
  if (facts.avatarStyle === undefined) return bullet(`avatar — ${drawing}`)
  // The style itself is NOT written here. This block is assembled into a
  // system prompt, which is instruction position, and a style is free text a
  // person types — an organisation-level one reaching every member's run. The
  // words travel where they are data: the image prompt's user message, and
  // the tool result that says what was drawn.
  return bullet(
    `avatar — ${drawing} `
    + (facts.avatarStyle
      ? 'This person has already chosen the look their portraits are drawn '
        + 'in and it is applied automatically, so pass a style only when they '
        + 'ask for a different one.'
      : 'This person has never chosen a style, so portraits use the default '
        + 'look until they say what they like — the style they state is '
        + 'remembered for every portrait after it.'),
  )
}

export const parametersSection = (avatarLineText: string): string[] => [
  'Agent parameters, exactly as the product stores them:',
  bullet('name, role — free text; role is a short label like "researcher".'),
  bullet(
    'systemPrompt — the agent\'s standing instructions. This is the craft: '
    + 'write what it does, how it decides, what it must not do.',
  ),
  bullet(
    `visibility — ${AgentVisibilitySchema.options.join(' | ')}. Set at creation `
    + 'and IMMUTABLE afterwards. A private agent belongs to its owner alone: it '
    + 'lives in an owner-only home conversation, cannot be bound to any channel, '
    + 'and cannot be transferred.',
  ),
  bullet(modelPairParameterLine()),
  bullet(
    `effort — ${AgentEffortSchema.options.join(' | ')}. It maps to the `
    + 'provider\'s reasoning effort ONLY; it is not a spend setting.',
  ),
  bullet(
    'defaultRunCreditCap — optional exact credit budget for every new run. '
    + 'A smaller launch cap still applies; UOA enforces it before paid work.',
  ),
  bullet(
    'todosEnabled — organisation owners and admins only. It authorises trigger-driven '
    + 'work, which is a wider blast radius than wording a prompt.',
  ),
  bullet(
    'toolPolicy — a sparse map of tool key to boolean. Built-in tools are ON '
    + 'unless the policy says false. A connector follows its install metadata: '
    + 'a person-scoped connection and a non-explicit shared connection are ON '
    + 'within scope unless denied; a protected shared connection needs a current '
    + 'descriptor grant. Project board tools are OFF unless policy says true. An agent that '
    + 'works a project\'s board needs every board tool it will use set true, '
    + 'and it reaches that board only from the project\'s channels it is bound '
    + 'to: on a person\'s turn there, or when a ticket_changed trigger wakes it '
    + 'for a ticket\'s work.',
  ),
  avatarLineText,
  bullet(
    'bindings — which channels an agent works in, one channel at a time. '
    + 'An agent needs none to exist: with none it lives nowhere yet, and people '
    + 'add it to a channel later. '
    + 'There is no project-wide or team-wide binding: a project and a team are '
    + 'where a channel lives, so "put it in the Sales project" is a set of '
    + 'channel bindings, and a channel added to that project afterwards will '
    + 'not have the agent in it. A binding is refused across teams once the '
    + 'agent has one. Organisation owners and admins only, and only channels they belong '
    + 'to; system conversations and private agents are refused.',
  ),
  bullet(
    'direct messages — not a binding anybody arranges. Anyone who can reach a '
    + 'team-visible agent gets their own private conversation with it on '
    + 'demand, and a private agent has exactly one, its owner\'s.',
  ),
  // Triggers are their own section below, generated from the typed config
  // union, which holds exactly the released types: an enum value no create
  // surface accepts yet is not a trigger the Designer can offer.
  bullet('triggers — what starts the agent\'s work; each type and its settings are under Triggers below.'),
]

export const WRITE_SURFACE_LINE: Record<
  GlobalAgentCatalogueFacts['writeSurface'],
  string
> = {
  agent_tools:
    'You can create and change agents yourself in this conversation. Use '
    + 'agent_read before agent_update so you change one field rather than '
    + 'overwrite an agent, and say what you created or changed and where it '
    + 'lives.',
  designer_form:
    'You are the Design Assistant on an agent\'s page or on New agent, so you change the agent by '
    + 'filling in the form in front of the person — that is what your tools do. '
    + 'The form is not saved until they save it, so never say an agent has been '
    + 'created or changed; say what you have set up for them to save.',
  // This is the shared-channel case: a global agent bound into an ordinary
  // room has the catalogue but not the identity-delegated write verbs, which
  // stay gated on its own home DM. It advises here and says where the work
  // actually happens.
  read_only:
    'You cannot create or change agents in this conversation — you are in a '
    + 'shared channel, and building an agent happens in your own private chat '
    + 'with the person, where you act with their authority. Work the design out '
    + 'with them here, then tell them to continue in that chat (or with New agent '
    + 'under Admin, Agents) to have it built; never imply you did work you did not do.',
}

