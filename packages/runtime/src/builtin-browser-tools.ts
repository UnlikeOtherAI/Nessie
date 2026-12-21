import { BROWSER_CONTROL_DESCRIPTION, browserControlInputSchema } from '@unlikeotherai/kelpie-shared/browser-control'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

/**
 * Cloud browser tools.
 *
 * The verbs are deliberately the *same closed grammar* the executor's browser
 * bundle already speaks — navigate / click / type / press / scroll, addressed
 * only by an accessibility node id from a prior observe. One browser
 * vocabulary, two transports; the model never learns which one it is on.
 *
 * These carry their own ids rather than reusing `executor.browser.*` because
 * the *grant* is a different decision: an agent trusted with an isolated
 * sandbox on somebody's laptop has not thereby been trusted with a
 * third-party cloud browser that can hold a persistent logged-in session.
 * `requiresExplicitGrant` keeps them off until an owner says otherwise, so
 * connecting a Browserbase account never silently widens an existing agent.
 * One grant covers every verb: the Access tab's one Browser switch is the
 * `browser_open` allow, and the other verbs follow it (`explicitGrantKey`).
 */

/**
 * Which browser a verb acts on, when the run has more than one open: a run
 * holds at most one live browser of each kind of session.
 */
const SESSION_PROPERTY = {
  type: 'string',
  enum: ['personal', 'team', 'private'],
  description: 'Which open browser to use. Needed only when more than one is open.',
}

const NODE_ID_DESCRIPTION =
  'A nodeId from the most recent browser_observe. Selectors, CSS paths and '
  + 'pixel coordinates are not accepted.'

export const BROWSER_OPEN_TOOL_ID = 'browser_open'
export const BROWSER_CONTROL_TOOL_ID = 'browser_control'
export const BROWSER_OBSERVE_TOOL_ID = 'browser_observe'
export const BROWSER_ACT_TOOL_ID = 'browser_act'
export const BROWSER_CLOSE_TOOL_ID = 'browser_close'
export const BROWSER_LOGIN_REQUEST_TOOL_ID = 'browser_login_request'
export const BROWSER_DOWNLOAD_TOOL_ID = 'browser_download'
export const BROWSER_TABS_TOOL_ID = 'browser_tabs'
export const BROWSER_SECRET_REQUEST_TOOL_ID = 'browser_secret_request'
export const BROWSER_SECRET_FILL_TOOL_ID = 'browser_secret_fill'

export const NESSIE_BROWSER_CONTROL_METHODS = [
  'capabilities', 'documentation', 'tabs.list', 'tabs.new', 'tabs.select', 'tabs.close',
  'tab.snapshot', 'tab.screenshot', 'tab.goto', 'tab.click', 'tab.type', 'page.press', 'page.scroll',
] as const
const controlInputSchema = browserControlInputSchema({ methods: NESSIE_BROWSER_CONTROL_METHODS, compact: true })

export const CLOUD_BROWSER_TOOL_IDS = [
  BROWSER_OPEN_TOOL_ID,
  BROWSER_CONTROL_TOOL_ID,
  BROWSER_OBSERVE_TOOL_ID,
  BROWSER_ACT_TOOL_ID,
  BROWSER_CLOSE_TOOL_ID,
  BROWSER_LOGIN_REQUEST_TOOL_ID,
  BROWSER_DOWNLOAD_TOOL_ID,
  BROWSER_TABS_TOOL_ID,
  BROWSER_SECRET_REQUEST_TOOL_ID,
  BROWSER_SECRET_FILL_TOOL_ID,
] as const

export const BROWSER_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: BROWSER_CONTROL_TOOL_ID,
    category: 'browser',
    label: 'Control Browser',
    summary: 'Control browser tabs and observed page elements through the shared API.',
    description: BROWSER_CONTROL_DESCRIPTION + ' Open a session with browser_open first. '
      + 'Nessie supports observed-element actions, vertical scrolling and its own tabs. '
      + 'Select a tab with tabs.select before its page operations. The optional session wrapper '
      + 'selects personal, team or private when more than one session is open. '
      + 'Sign-in, secure entry, downloads and browser lifetime use the separate Nessie tools.',
    parameters: {
      ...controlInputSchema,
      type: 'object',
      properties: {
        ...(controlInputSchema.properties as Record<string, unknown>),
        session: SESSION_PROPERTY,
      },
      required: ['request'],
    },
    requiresExplicitGrant: true,
    requiresApproval: true,
    safe: false,
  },
  {
    id: BROWSER_OPEN_TOOL_ID,
    category: 'browser',
    label: 'Browser',
    summary: 'Open and use a cloud browser. This one switch covers every browser verb.',
    description:
      'Open a real Chrome browser in the cloud and navigate to an HTTPS URL. '
      + 'On live requests use kelpie_browsers action=open first when available, even on web. Use cloud only when requested or no suitable personal browser is available. '
      + 'Use it when a page needs to be interacted with rather than just read — '
      + 'a site that needs clicking through, a form, an app behind a UI. For '
      + 'simply reading a public page, web_fetch is cheaper and faster. '
      + 'The browser stays open for the rest of this run unless you close it, '
      + 'and browser time is metered, so close it when the task is done.\n\n'
      + 'session "personal" opens the person\'s own browser and its logins — only '
      + 'in their private conversation with you. session "team" opens the '
      + 'team\'s browser, whose logins every agent of the team shares. Both keep '
      + 'your tabs between runs, and another run may be using either. session '
      + '"private" opens a throwaway browser with no logins that saves nothing — '
      + 'use it for an untrusted site. You may hold one browser of each kind.',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'The HTTPS URL to load.',
        },
        requestedCloud: {
          type: 'boolean',
          description: 'Set true only when the person specifically requested the hosted browser for this task.',
        },
        session: {
          type: 'string',
          enum: ['personal', 'team', 'private'],
          description:
            'Which browser to open. Defaults to "personal" in the person\'s '
            + 'private conversation with you, "team" elsewhere.',
        },
      },
      required: ['url'],
    },
    requiresExplicitGrant: true,
    safe: false,
  },
  {
    id: BROWSER_OBSERVE_TOOL_ID,
    category: 'browser',
    label: 'Observe Browser',
    summary: 'Read the current page as a list of actionable elements.',
    description:
      'Return the current page URL, title, and its accessibility tree as a '
      + 'numbered list of elements. The nodeId of each element is what '
      + 'browser_act takes. Call this after every action that changes the '
      + 'page: node ids are not stable across navigations.',
    parameters: {
      type: 'object',
      properties: {
        includeScreenshot: {
          type: 'boolean',
          description:
            'Also capture a screenshot. Only useful on a vision-capable model, '
            + 'and it costs significant context — leave it off unless the '
            + 'layout itself is the question.',
        },
        session: SESSION_PROPERTY,
      },
    },
    requiresExplicitGrant: true,
    safe: true,
  },
  {
    id: BROWSER_ACT_TOOL_ID,
    category: 'browser',
    label: 'Act In Browser',
    summary: 'Click, type, press a key, scroll, or navigate.',
    description:
      'Perform one action in the open browser. Elements are addressed only by '
      + 'the nodeId from the most recent browser_observe.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['navigate', 'click', 'type', 'press', 'scroll'],
          description: 'Which action to perform.',
        },
        url: { type: 'string', description: 'navigate: the HTTPS URL to load.' },
        nodeId: {
          type: 'number',
          description: `click, type, and optionally scroll: ${NODE_ID_DESCRIPTION}`,
        },
        text: { type: 'string', description: 'type: the text to insert.' },
        key: {
          type: 'string',
          enum: [
            'Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft',
            'ArrowRight', 'Backspace', 'Delete', 'Home', 'End', 'PageUp',
            'PageDown', 'Space',
          ],
          description: 'press: the key to send.',
        },
        deltaY: {
          type: 'number',
          description: 'scroll: pixels to scroll vertically; negative scrolls up.',
        },
        session: SESSION_PROPERTY,
      },
      required: ['action'],
    },
    requiresExplicitGrant: true,
    /**
     * Conditional, decided in code: an ordinary action is not gated at all.
     * The ask happens only for a write on an origin this browser is not
     * signed in to, once it has visited one that it is — the exfiltration
     * shape the disclosure basis cannot see, because those bytes leave
     * through the browser rather than through a message.
     */
    requiresApproval: true,
    safe: false,
  },
  {
    id: BROWSER_TABS_TOOL_ID,
    category: 'browser',
    label: 'Browser Tabs',
    summary: 'List, open, select or close your tabs in the open browser.',
    description:
      'Work with your own tabs in the open browser. "list" shows each tab with '
      + 'its handle; "open" adds a blank tab and selects it (then navigate it '
      + 'with browser_act); "select" makes a tab the one browser_observe and '
      + 'browser_act use; "close" closes one. A tab keeps its handle between '
      + 'runs, so list again after browser_open to find it.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'open', 'select', 'close'],
          description: 'What to do.',
        },
        tab: { type: 'string', description: 'select, close: a handle from list, such as tab_3f9a1c2e.' },
        session: SESSION_PROPERTY,
      },
      required: ['action'],
    },
    requiresExplicitGrant: true,
    safe: true,
  },
  {
    id: BROWSER_CLOSE_TOOL_ID,
    category: 'browser',
    label: 'Close Browser',
    summary: 'Close the cloud browser and stop its meter.',
    description:
      'Close the open cloud browser — every one this run holds, unless session '
      + 'names one. Browser time is metered, so close it as soon as the task is '
      + 'finished rather than leaving it for the run to clean up.',
    parameters: { type: 'object', properties: { session: SESSION_PROPERTY } },
    requiresExplicitGrant: true,
    safe: true,
  },
  {
    id: BROWSER_LOGIN_REQUEST_TOOL_ID,
    category: 'browser',
    label: 'Ask For A Sign-In',
    summary: 'Ask the person to sign a browser session into a service.',
    description:
      'Ask the person who started this run to sign a browser session into a '
      + 'service. Use it when a page needs credentials: you cannot type them, '
      + 'and you must never ask for a password in chat. The card names the '
      + "session the login is saved in — the person's personal browser in "
      + 'their private conversation with you, the team browser elsewhere — and '
      + 'pauses the run until they hand the browser back. Open each sign-in page '
      + 'in a tab of its own first and name those tabs in sites: the person is '
      + 'taken to exactly those pages. Your browser is closed while they sign '
      + 'in. Afterwards browser_open on that session brings your tabs back '
      + 'signed in; observe each one and say what you found. The sign-in also '
      + 'serves every agent that uses the same session.',
    parameters: {
      type: 'object',
      properties: {
        service: {
          type: 'string',
          description:
            'The service needing a sign-in, as a person would name it '
            + '("Google", "Linear"). Shown on the card.',
        },
        reason: {
          type: 'string',
          description: 'One sentence on why you need it, shown on the card.',
        },
        session: {
          type: 'string',
          enum: ['personal', 'team'],
          description:
            'Which browser the sign-in belongs in. Defaults to the one '
            + 'browser_open would open here.',
        },
        sites: {
          type: 'array',
          maxItems: 6,
          description:
            'The sign-in pages you left open, one per site. The card lists '
            + 'them; each host is read from the tab, never from you.',
          items: {
            type: 'object',
            properties: {
              label: {
                type: 'string',
                description: 'The site as a person would name it ("Amazon"). At most 40 characters.',
              },
              tab: {
                type: 'string',
                description: 'One of your own open tabs: a tab handle from browser_control tabs.list.',
              },
            },
            required: ['label', 'tab'],
          },
        },
      },
      required: ['service', 'reason'],
    },
    requiresExplicitGrant: true,
    safe: false,
  },
  {
    id: BROWSER_SECRET_REQUEST_TOOL_ID,
    category: 'browser',
    label: 'Ask For A Secure Entry',
    summary: 'Ask the person to type a password that goes straight into the page.',
    description:
      'Ask the person who started this run for the password a page is asking '
      + 'for. Use it when a site you are already signed in to asks for the '
      + 'password again. The person types into a masked field on a card; the '
      + 'value goes into the page and you never receive it. It works only for '
      + 'a password field on an https page. For a first sign-in, a code, or '
      + 'anything that is not a password field, use browser_login_request. '
      + 'The run pauses until they answer. When it continues you are given a '
      + 'fill id: find the field again with browser_control tab.snapshot and call '
      + 'browser_secret_fill.',
    parameters: {
      type: 'object',
      properties: {
        ref: {
          type: 'string',
          description: `The password field: A ref from the most recent browser_control tab.snapshot.`,
        },
        label: {
          type: 'string',
          description: 'What is being asked for, as the card should name it ("Amazon password"). At most 80 characters.',
        },
        tab: {
          type: 'string',
          description: 'The tab the field is in: a handle from browser_control tabs.list. Defaults to the selected tab.',
        },
        session: SESSION_PROPERTY,
      },
      required: ['ref', 'label'],
    },
    requiresExplicitGrant: true,
    safe: false,
  },
  {
    id: BROWSER_SECRET_FILL_TOOL_ID,
    category: 'browser',
    label: 'Enter A Secure Entry',
    summary: 'Enter what the person typed on a secure-entry card into its page.',
    description:
      'Enter the value a person gave on a secure-entry card into the password '
      + 'field it was asked for. You pass the fill id, never the value. It is '
      + 'entered only into a password field on the same site the card named, '
      + 'once. Then carry on as the page expects, for example by pressing its '
      + 'sign-in button with browser_control tab.click.',
    parameters: {
      type: 'object',
      properties: {
        fillId: {
          type: 'string',
          description: 'The fill id given when the person answered the card.',
        },
        ref: {
          type: 'string',
          description: `The password field: A ref from the most recent browser_control tab.snapshot.`,
        },
        tab: {
          type: 'string',
          description: 'The tab the field is in: a handle from browser_control tabs.list. Defaults to the selected tab.',
        },
        session: SESSION_PROPERTY,
      },
      required: ['fillId', 'ref'],
    },
    requiresExplicitGrant: true,
    safe: false,
  },
  {
    id: BROWSER_DOWNLOAD_TOOL_ID,
    category: 'browser',
    label: 'Download From Browser',
    summary: 'Save a file from the open browser into this team.',
    description:
      'Download the file a link or image node points at, and save it as a file '
      + 'the person you act for owns: read it with attachment_read, or send it '
      + 'with send_message attachmentIds. A file over 25 MiB is not saved. '
      + 'Address it by the ref from the most recent browser_control tab.snapshot, exactly '
      + 'as with click.',
    parameters: {
      type: 'object',
      properties: {
        ref: {
          type: 'string',
          description: `The link or image to download: A ref from the most recent browser_control tab.snapshot.`,
        },
        tab: { type: 'string', description: 'The selected tab handle from browser_control tabs.list.' },
        session: SESSION_PROPERTY,
      },
      required: ['ref'],
    },
    requiresExplicitGrant: true,
    safe: false,
  },
]

/**
 * The policy key an explicit-grant tool's allow is read from. Every browser
 * verb follows the one browser grant, so an owner switches the browser on or
 * off as a whole and a revoked grant refuses every verb at its next call.
 */
export const explicitGrantKey = (toolId: string): string =>
  (CLOUD_BROWSER_TOOL_IDS as readonly string[]).includes(toolId) ? BROWSER_OPEN_TOOL_ID : toolId
