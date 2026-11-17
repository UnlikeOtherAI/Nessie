import {
  AppConnectRequestToolInputSchema,
  AppConnectRequestToolOutputSchema,
  AppSearchToolInputSchema,
  AppSearchToolOutputSchema,
} from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const APP_SEARCH_TOOL_ID = 'app_search'
export const APP_CONNECT_REQUEST_TOOL_ID = 'app_connect_request'

export const APP_SEARCH_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: APP_SEARCH_TOOL_ID,
  category: 'apps',
  summary: 'Find an app that connects a service the person needs.',
  label: 'Search Apps',
  description:
    'Find an app that connects a service the person needs, such as the account behind a private '
    + 'page, file, repository, inbox or record you could not open. '
    + 'It returns apps this person already has connected, apps Nessie made, reviewed or curated, and their '
    + 'organisation’s own apps; "support" says which and "note" says what to do next. Offer the one '
    + 'that fits with app_connect_request, using its catalogEntryId exactly. An app marked connected '
    + 'is already usable, so read through it instead of offering it. '
    + 'An app marked nessie_curated is the service’s own app, listed by Nessie and not yet tested by it. '
    + 'If apps come back and none fits, search again with includeUnreviewed:true: that checks the '
    + 'wider public catalogue, which Nessie has not reviewed, and returns only apps published by the '
    + 'maker of the service itself. When nothing fits after that, tell the person no supported app '
    + 'exists; do not offer something else. Never invent an app, connection link, account or credential.',
  parameters: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'The service to connect, by its plain name when you know it (for example the '
          + 'site a private link points to), otherwise the capability needed.',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: 10,
        description: 'Maximum number of matching Apps to return (default 5).',
      },
      includeUnreviewed: {
        type: 'boolean',
        description: 'Set true only when a search without it returned apps and none fits. A search that '
          + 'returned none has already checked. Slower.',
      },
    },
    required: ['query'],
  },
  safe: true,
  inputSchema: AppSearchToolInputSchema,
  outputSchema: AppSearchToolOutputSchema,
}

/**
 * An agent presentation tool. It is intentionally an ordinary default-allow
 * builtin: a person can ask any agent to begin setup without first editing
 * a policy. A per-agent `false` policy remains an ordinary hard deny.
 */
export const APP_CONNECT_REQUEST_TOOL_DEFINITION: BuiltinToolDefinition = {
  id: APP_CONNECT_REQUEST_TOOL_ID,
  category: 'apps',
  summary: 'Offer an in-chat card to connect one of up to three Apps.',
  label: 'Request App Connection',
  requiresLiveRequester: true,
  description:
    'Post a card in this conversation that lets the person connect one of up to three apps '
    + 'returned by app_search. Only they can use it. The card installs nothing and proves '
    + 'nothing by itself: the person signs in or enters a key inside it, so never paste a link or '
    + 'ask for a credential. Set wait:true when their request cannot continue without the '
    + 'connection: the run pauses on the card, so the reason is the last thing they read from you '
    + 'until they connect, then it picks up by itself and you finish what they asked through the '
    + 'connected app.',
  parameters: {
    type: 'object',
    properties: {
      candidateCatalogEntryIds: {
        type: 'array',
        minItems: 1,
        maxItems: 3,
        items: {
          type: 'string',
          format: 'uuid',
          description: 'A catalogEntryId returned by app_search.',
        },
        description: 'One to three real Apps to offer.',
      },
      reason: {
        type: 'string',
        description: 'One short line to the person, in their language, saying what you need the '
          + 'connection for. It is posted above the card, so write it as you would say it to them.',
      },
      wait: {
        type: 'boolean',
        description: 'True when the person’s request cannot continue until the app is connected. '
          + 'The run pauses here and continues by itself once the connection works, fails or the '
          + 'card expires.',
      },
    },
    required: ['candidateCatalogEntryIds', 'reason'],
  },
  safe: false,
  inputSchema: AppConnectRequestToolInputSchema,
  outputSchema: AppConnectRequestToolOutputSchema,
}

export const APP_SETUP_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  APP_SEARCH_TOOL_DEFINITION,
  APP_CONNECT_REQUEST_TOOL_DEFINITION,
]
