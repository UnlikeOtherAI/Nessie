import { phoneBack } from './phone-back.mjs'
import { phoneEdgeSwipe } from './phone-edge-swipe.mjs'
import { phoneGestureLifecycleCases } from './phone-gesture-lifecycle.mjs'
import { phonePush } from './phone-push.mjs'
import { phoneTabSwitch } from './phone-tab-switch.mjs'
import { phoneBoardSwitch } from './phone-board-switch.mjs'
import { desktopSelect, tabletSelect } from './wide-select.mjs'
import { desktopSplitPush, tabletSplitPush } from './split-push.mjs'
import { phoneColdStart } from './phone-cold-start.mjs'
import { phoneIntentStrip } from './phone-intent-strip.mjs'
import { phoneKnowledgeNavigation } from './phone-knowledge-navigation.mjs'
import { phoneKnowledgeAgentsDirectory } from './phone-knowledge-agents-directory.mjs'
import { desktopChatHistory } from './desktop-chat-history.mjs'
import { desktopBrowserPushTenant } from './desktop-browser-push-tenant.mjs'
import { desktopAgentToolsSaveOnPress } from './desktop-agent-tools-save-on-press.mjs'
import { desktopAgentMessageHistory } from './desktop-agent-message-history.mjs'
import { desktopProjectDashboardTile } from './desktop-project-dashboard-tile.mjs'
import { desktopKnowledgeCrossNavigation } from './desktop-knowledge-cross-navigation.mjs'
import { desktopKnowledgeAgentTree } from './desktop-knowledge-agent-tree.mjs'
import { desktopDashboardLiveWorkspace } from './desktop-dashboard-live-workspace.mjs'
import { desktopWorkflowFailureAlert, phoneWorkflowRunBack } from './desktop-workflow-failure-alert.mjs'
import { desktopTriggerHealthAlert } from './desktop-trigger-health-alert.mjs'
import { desktopTriggerMembershipError } from './desktop-trigger-membership-error.mjs'

export const CASES = [
  phonePush,
  phoneBack,
  phoneEdgeSwipe,
  ...phoneGestureLifecycleCases,
  phoneTabSwitch,
  phoneBoardSwitch,
  tabletSelect,
  desktopSelect,
  tabletSplitPush,
  desktopSplitPush,
  phoneColdStart,
  phoneIntentStrip,
  phoneKnowledgeNavigation,
  phoneKnowledgeAgentsDirectory,
  desktopChatHistory,
  desktopBrowserPushTenant,
  desktopAgentToolsSaveOnPress,
  desktopAgentMessageHistory,
  desktopProjectDashboardTile,
  desktopKnowledgeCrossNavigation,
  desktopKnowledgeAgentTree,
  desktopDashboardLiveWorkspace,
  desktopWorkflowFailureAlert,
  phoneWorkflowRunBack,
  desktopTriggerHealthAlert,
  desktopTriggerMembershipError,
]
