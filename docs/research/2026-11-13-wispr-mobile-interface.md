# Wispr Flow mobile interface research

Checked 13 November 2026 against Wispr Flow's official help center and product site. The help center currently describes distinct mobile patterns: an iOS third-party keyboard and an Android floating bubble over the user's existing IME. These are product behaviors described by Wispr, not guarantees that every app exposes compatible text input.

## Visual reference

The first research pass saved only a homepage marketing image. The parent then
inspected the official [iPhone App Store listing](https://apps.apple.com/us/app/wispr-flow-ai-voice-keyboard/id6497229487)
and [Android Play listing](https://play.google.com/store/apps/details?id=com.wispr.flowapp)
on 13 November 2026 and downloaded their published promotional screenshots.
These are official store composites, not captures of an installed app we used.

- The iPhone second screenshot depicts Messages above a pale keyboard panel:
  Cancel at top left, Finish at top right, a central listening waveform and a
  globe control at bottom left. A black active-session pill sits above the host
  app. This establishes the visual arrangement, not a supported app-return API.
- Android's second screenshot depicts an existing dark QWERTY keyboard with a
  floating cancel/waveform/finish control above it. It supports the distinction
  between Wispr's overlay and Nessie's requested IME keyboard.
- The first image on each store is an illustration/marketing cover, with no
  native interaction evidence. No mobile home or settings layout is inferred
  from those covers.

Published image sources:
[iPhone recording keyboard](https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/f6/51/05/f65105e5-b334-7b6e-6842-57711082839b/iPhone-6.7-Pro-Max-1290x2796-2.png/314x680bb.webp),
[Android recording controls](https://play-lh.googleusercontent.com/0nw5du-A-0QT5ukY7DcQ87iDNZcfEUL9zmAEucrl_KsBUF9sgTKW7fPYyQVvqbwCgcqcSwR9_w0KpunO_4LZmA=w1052-h592-rw).
The downloaded images stay in ignored artifacts and are shown separately from
Nessie evidence; no screenshot is committed.

## iPhone flow map

| Stage | Wispr-documented experience | Evidence and limits |
| --- | --- | --- |
| Home and onboarding | Install and open the app, sign in, choose Dictation/Notetaker, then follow the keyboard walkthrough. Onboarding resumes if interrupted. | [First setup](https://docs.wisprflow.ai/articles/3152211871-setup-guide), updated Nov 13. The app home/history content is not fully specified by the setup guide. |
| Enable keyboard | Setup links to iOS Settings. Add Wispr Flow under General → Keyboard → Keyboards, open its entry, enable Allow Full Access, confirm the system prompt, then return to Flow. | [Keyboard setup](https://docs.wisprflow.ai/articles/7453988911-set-up-the-flow-keyboard-on-iphone). Full Access is separate from microphone permission. |
| Permission states | Missing Full Access yields a keyboard message and Finish setup route. Microphone access must be requested by the containing app; a keyboard cannot show the iOS microphone prompt. | Same setup article and [microphone troubleshooting](https://docs.wisprflow.ai/articles/4351452717-troubleshooting-mic-issues). Wispr documents distinct blocked states and recovery actions. |
| Keyboard ready | In a standard text field, switch keyboards using the globe picker. The Flow keyboard has a mic or Start control, then recording and a checkmark to finish; X cancels. | [Starting dictation](https://docs.wisprflow.ai/articles/6409258247-starting-your-first-dictation). On some fields, iOS/system keyboard replaces Flow; some custom fields do not support third-party keyboards. |
| Cross-app recording and return | Wispr says in-place start is used in some contexts; elsewhere Start can open Flow to record. It asks for confirmation to return automatically when available; otherwise the user can swipe right from the bottom edge to return. | [Keyboard setup](https://docs.wisprflow.ai/articles/7453988911-set-up-the-flow-keyboard-on-iphone). Auto-return varies by app, account, and iOS version. A “Flow is on” manual return screen covers failure or timeout. This is a particularly strong pattern for Nessie: show the expected manual return path clearly and do not imply universal automatic handoff. |
| Insertion and recovery | Dictation completes with checkmark and formatted text appears at the focused cursor. A return within 10 seconds can continue; after expiry the next launch opens Flow normally. Errors distinguish permissions, network, silence, audio capture and transcription retry. | Same setup article. Wispr documents insertion into standard iOS text fields; the exact behavior depends on the host app and keyboard support. |
| Home/history and language/settings | The main app holds past dictations, personalization, account settings and help. Language selection is part of onboarding. | [App navigation](https://docs.wisprflow.ai/articles/5096240724-navigating-the-wispr-flow-app-desktop-ios-and-android) and [setup](https://docs.wisprflow.ai/articles/3152211871-setup-guide). Exact history screen layout and settings hierarchy need direct mobile capture; don't infer visual details from prose. |

## Android flow map

| Stage | Wispr-documented experience | Evidence and limits |
| --- | --- | --- |
| Home and onboarding | Sign in, complete introduction and language/practice screens, then grant permissions. | [Android setup](https://docs.wisprflow.ai/articles/8858845757-setup-wispr-flow-on-android-android-settings), updated Nov 11. |
| Permissions | Allow microphone, Display over other apps, and the main Wispr Flow Accessibility service to insert text. Keep the standard keyboard. A persistent “Voice ready” notification accompanies the background service. | Same setup article and [Android system requirements](https://docs.wisprflow.ai/articles/1036674442-supported-devices-and-system-requirements). These permissions are Wispr's implementation choices, not general requirements for all Android dictation apps. |
| Bubble/IME | With a regular text field and keyboard open, a floating Flow Bubble appears above the user's existing keyboard. Tap to dictate; long-press is push-to-talk. Bubble hides when keyboard is dismissed and is suppressed for password, numeric/phone fields and restricted banking contexts. | [Android first dictation](https://docs.wisprflow.ai/articles/5906198129-starting-your-first-dictation) and [requirements](https://docs.wisprflow.ai/articles/6409258247-flow-bubble-requirements). This is not a replacement IME. Bubble size and shrink behavior are configurable. |
| Insertion/recovery | Wispr uses accessibility to insert at cursor or replace selected text. If insertion is unavailable, its recovery card routes to accessibility settings; overlay/mic failures have separate cards. Some apps may require manual paste. | [Android setup](https://docs.wisprflow.ai/articles/8858845757-setup-wispr-flow-on-android-android-settings) and [troubleshooting](https://docs.wisprflow.ai/articles/5002934560-Troubleshooting-the-Flow-Bar-%28Desktop%29-and-Flow-Bubble-%28Android%29). |
| Language/settings | Language choices are selected during setup; Flow Bubble size and idle shrinking are in Settings. | [Android setup](https://docs.wisprflow.ai/articles/8858845757-setup-wispr-flow-on-android-android-settings), [bubble sizing](https://docs.wisprflow.ai/articles/2807859589-customize-flow-bubble-size-and-shrink-behavior-on-android). |

## Public platform guarantees versus product behavior

- **iOS:** Apple publicly defines third-party keyboard extensions, host-app keyboard presentation, and user-controlled Full Access in its [Custom Keyboard](https://developer.apple.com/documentation/uikit/keyboards_and_input/creating_a_custom_keyboard) documentation. Wispr's particular recording control, Full Access explanation, cross-app launch/return behavior, timing window and insertion flow are product implementation claims. They are not platform guarantees. Design Nessie around honest foreground recording and a visible manual-return path; do not depend on private APIs or promise arbitrary background capture.
- **Android:** Android publicly supports input method services and separately supports overlay and accessibility services through user-granted settings. Wispr's floating bubble plus accessibility insertion is its selected architecture, not an OS guarantee that every field/app permits overlays or text insertion. Nessie uses its own IME as requested, with the public input connection for insertion; it does not add Wispr’s overlay or Accessibility service. Surface a manual-return/Paste route when direct insertion is unavailable.
- Neither OS guarantees that an app's custom text field accepts a third-party keyboard or external text insertion. Product copy should identify permissions and unsupported contexts without suggesting that permission alone guarantees success.

## Design takeaways for Nessie Dictation

1. Keep an app home for history, settings, language and setup status; make the actual recording affordance reachable inside the writing context.
2. On iOS, present a keyboard-native mic/start, recording, cancel and finish state, with explicit Full Access and microphone recovery. Treat app foregrounding and return as real visible states; manual return must remain understandable.
3. On Android, retain the requested reusable IME architecture. Borrow clear recording, cancel and finish controls without adding overlay or Accessibility permissions solely to match Wispr.
4. Wispr claims “every app” at the product level, while its own help documents unsupported custom fields, restricted contexts and fallbacks. Nessie should describe capability at the level its actual integration supports.
5. The official store composites now provide mobile recording-control references. Installed mobile home/settings, live handoff and insertion remain unobserved; do not describe the composites as physical acceptance.
