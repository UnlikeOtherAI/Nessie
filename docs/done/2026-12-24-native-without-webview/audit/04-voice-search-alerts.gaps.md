# Area 04 – voice, search, alerts, news, feedback, deep research, presence

Paths are relative to the repo root. I = `mobile/modules/nessie-chat/ios`, K = `mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat`, V = `mobile/modules/nessie-voice-call/ios`.

## Who does what in a voice call

| Question | iOS | Android |
|---|---|---|
| Captures audio | Native (V/GeminiLiveClient.swift, CallKit session) | Native (K/voice/AgentLiveSession.kt) |
| Holds the realtime connection | Native, Gemini Live only (V/NessieVoiceApi.swift:95 asks `provider: "gemini"`) | Native, Gemini only (K/voice/VoiceApi.kt:55) |
| Shows call UI | CallKit plus native controls (I/ChatVoiceProvisioner.swift:9) | Foreground service with End action plus in-chat controls (K/voice/AgentVoiceControls.kt:15, AgentCallService.kt) |
| Handles incoming-call pushes | Nobody natively. The RN shell only dismisses a ring notification when it is cancelled. The tap opens `/channels/:id?incomingCall=` which is not an allowed room query natively, so it hands back to the page | Same |
| Person-to-person calls with no page | Start, join (opens meet link externally), cancel and end work (I/ConversationController.swift:306). Ringing, accept and decline do not | Same (K/conversation/ConversationCalls.kt:17) |

Web also supports OpenAI WebRTC and Fish transports; native never requests them. UNSURE what happens to an agent or team configured for one of those: I would need the policy that sets `supportsFish`/provider (api/src/routes/voice.ts:229 `resolveCallProvider`) and a run on a device.

## Gaps, most important first

### Push token registration and unregistration
- Web: `admin/src/lib/native-push-registration.ts:7`, `native-push-ownership.ts:81` POST `/api/v1/messaging/devices` after the page receives `nessie:native-push-token`.
- iOS/Android: the RN shell gets the APNs/FCM token (`mobile/src/lib/push-notifications.ts:94`) but only injects it into the WebView (`mobile/App.tsx:436`). No Swift/Kotlin code registers or unregisters a device. Page-fed on both.
- Kind: page-fed
- API: POST `/api/v1/messaging/devices` (ownership proof), unregister on sign-out
- Size: S per platform (token is already available in the shell; needs session + API call + sign-out hook)

### Push-surface and presence heartbeats
- Web: `admin/src/bridges/PushSurfacePresenceHeartbeat.tsx`, `lib/push-surface.ts`, `providers/PresenceProvider.tsx:42` (25 s heartbeat).
- iOS/Android: no sender (`rg push-surface` only hits `mobile/App.tsx` and `MobileAdminWebView.tsx`; no "heartbeat" in native). Result: pushes are not suppressed for the conversation being read and the person never appears online.
- Kind: missing
- API: POST `/api/v1/identity/push-surfaces/heartbeat` (api/src/routes/presence.ts:76), POST `/api/v1/identity/presence/heartbeat` (presence.ts:63)
- Size: S

### Incoming call ring, accept, decline and the ring-push deep link
- Web: `providers/IncomingCallProvider.tsx` and IncomingCallDialog, fed by SSE (`facades/calls/incoming-call-stream.ts`). Push opens `/channels/:id?incomingCall=<id>` (worker/src/control/call-ring-dispatch.ts:122).
- iOS/Android: no ringing UI, no accept/decline (never POSTs them). Ring push tap hands back to the page. Start/join/cancel/end are native.
- Kind: missing and hands-back
- API: POST `/api/v1/messaging/calls/:callId/accept` and `/decline` (api/src/routes/calls.ts:160), SSE of call events
- Size: M per platform (ring screen, SSE, action tokens, push routing)

### iPad global search overlay
- Web: `layouts/admin-shell/TopBarSearch.tsx`, `NativeSearchOverlay.tsx`.
- iPad: Search tab dispatches `nessie:open-search-overlay` into the WebView (`mobile/src/lib/native-tab-index-change.ts:25`). Phones have native `/search` (I/Projects/WorkUtilityPages.swift:5, K/projects/WorkUtilityPages.kt:9).
- Kind: hands-back (iPad); Android tablet path not checked (UNSURE)
- API: GET `/api/v1/messaging/search` (api/src/routes/search.ts:25)
- Size: S (reuse the phone page in the iPad shell)

### Admin-only screens that exist only as page-published JSON
Notification preferences, quiet hours, muted list, supervisor alert kinds (`native-admin/Notifications.tsx`); focus mode; telephone numbers and call history (`facades/voice/telephone-calls.ts`); tool feedback; announcement editor; billing invoices; APNs/FCM credentials; DeepWater team on/off; Models > Audio device management.
- iOS: I/NativeAdminPage.swift reads `api.adminScreen`; Android K/NativeAdminPage.kt:26 reads `session.route.adminScreen`. Both go blank without the page.
- Kind: page-fed
- API: per screen; not listed here
- Size: L in total; each screen M

### Knowledge > Research list and personal research addresses
- Web: `facades/deep-water/navigation.ts`.
- Native: `/knowledge-base/views/deep-water-research` maps to the Tables page (I/Projects/KnowledgeBasePages.swift:34, K/projects/KnowledgeBasePages.kt:53); `?research=` is not an allowed knowledge query, so the page shows.
- Kind: hands-back
- API: DeepWater runs (api/src/routes/integrations/research-run-support.ts)
- Size: S

### Announcement confirmation (seen, acknowledge, remind)
- Web: `pages/AnnouncementsPage.tsx`. iOS/Android: no caller (`rg /confirmation`, `canRemind` find nothing).
- Kind: missing
- API: api/src/routes/platform-announcements.ts
- Size: S

### Platform banner, news toast, unread badge, images and video
- Web: `facades/announcements/hooks.ts`. Native news (I/Projects/WorkUtilityPages.swift:96, K/projects/WorkUtilityPages.kt:100) lacks `announcements/banner` (platform-announcements.ts:124), article images, YouTube, a toast and the account-menu badge.
- Kind: missing
- Size: S

### Search detail: coverage notice, highlighting, kind tiles, paging, remembered mode
- Web: `pages/SearchPage.tsx`. Native: query and lexical/hybrid only.
- Kind: missing (inside a native page)
- API: GET `/api/v1/messaging/search`
- Size: M

### Collaboration presence strip in documents and notes
- Web: `components/shared/presence/*`. No native equivalent (`rg presence` in native Projects finds nothing).
- Kind: missing
- Size: M

### Call quality of the native agent call
- iOS: a failed call is silent natively (`pendingFaults` read only by the RN shell). Android shows a banner with no retry. Neither shows a live transcript or elapsed time. Credit-ending warning behaviour not found natively (UNSURE).
- Kind: missing
- Size: S

### Finished voice-call card: full transcript
- Web card opens the transcript. Native shows duration, turns, summary (I/NativeDisplayCards.swift:125, K/cards/CardDisplay.kt:36). UNSURE if a transcript attachment opens natively.
- Kind: missing
- Size: S

### Alert destinations that hand back
- `/settings/accounts?tab=ai|mail` and `#fragment` addresses have no native presenter; some `/admin/*?query` ones (not fully traced; UNSURE). Alert lists are not live-updated.
- Kind: hands-back
- Size: S

### Foreground notifications: dev session toast and in-app message banner
- No native consumer of `executor.session.changed` or the in-app banner (`facades/notifications/in-app-message-banner.ts`).
- Kind: missing
- Size: S

### Web-search result pager
- `facades/web-search/*`; no native caller of `/integrations/web-search`.
- Kind: missing
- Size: S

### Card previews on Android
- iOS I/ChatTranscriptStore.swift:407 handles `cardPreviews`; Android has none.
- Kind: missing
- Size: S

### Deep research polish
- No plan comparison, no ReportReader source highlighting (`lib/research-report.ts`), no elapsed clock, no sign-in-again action on identity errors, no one-tap suggested depth. Native polls instead of an event stream.
- Kind: missing
- Size: M

### Feedback list pagination and shake-to-report
- Native Feedback (I/Projects/WorkUtilityPages.swift:175, K/projects/WorkUtilityPages.kt:180) shows one page; `providers/ShakeFeedbackContext.tsx` has no native trigger.
- Kind: missing
- Size: S

### Muted conversations list
- Mute from inside a conversation is native (I/ChannelInfoView.swift:352, K/conversation/ConversationRoomSettings.kt:52). The list to unmute from one place is page-fed.
- Kind: page-fed
- Size: S

## Checked and complete (INDEPENDENT on both platforms)
- Agent voice call (start, hold, end, usage, `pa_send` handoff, Gemini only)
- Composer dictation (cloud and local model)
- Person-to-person call start, join, cancel and end from the channel header
- Channel mute from inside a conversation
- Presence directory and manual presence state
- In-channel search
- Alerts list, unread filter, mark read, invite accept, and bell badge
- News feed, mark read and preferences
- Feedback list and submit (first page)
- DeepWater brief planning, start, cancel and artifact download
- Unread messages and Threads inbox with mark read
- Thread streams and run thinking log
- Dev session start
