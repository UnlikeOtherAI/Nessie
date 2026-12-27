import NessieUI
import SwiftUI
import UIKit

/// The screen of a call ringing for this person: who started it, where, and what they can do.
struct IncomingCallScreen: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var center: CallRingCenter

  private var title: String {
    switch center.presentation {
    case .ringing, .retryDecline: return L("Incoming call")
    case .open: return L("Call is open")
    case .missed: return L("Call missed")
    case .retry: return L("Couldn’t accept call")
    }
  }

  private var description: String {
    switch center.presentation {
    case .ringing: return L("Join when you’re ready, or decline this invitation.")
    case .open: return L("This call is already open. You can still join with the link.")
    case .missed:
      return L("This call is no longer ringing. The link remains available if the call is still running.")
    case .retry: return L("Try accepting again, or join from the link.")
    case .retryDecline: return L("call.actionError")
    }
  }

  var body: some View {
    VStack(spacing: NessieSpace.s0) {
      NessieTopBar(title, leading: .close({ if !center.pending { center.close() } }))
      NessieScreen(width: .full) {
        if let call = center.call {
          let name = call.callerName.isEmpty ? L("Unknown user") : call.callerName
          VStack(spacing: NessieSpace.s12) {
            ChatAvatar(
              name: name, photo: "", glyph: "", size: 96, background: palette.controlSurface,
              foreground: palette.text)
              .padding(.bottom, NessieSpace.s8)
              .accessibilityHidden(true)
            Text(verbatim: name).font(.title2.weight(.semibold)).foregroundStyle(palette.text)
            Text(verbatim: String(format: L("%@ started a call"), name))
              .font(.body).foregroundStyle(palette.text)
            Text(verbatim: String(format: L("in #%@"), call.channelName))
              .font(.body).foregroundStyle(palette.textMuted)
            Text(description).font(.body).foregroundStyle(palette.textMuted)
            if center.toneFailed {
              Text(L("The ringtone couldn’t be played.")).font(.caption).foregroundStyle(palette.warning)
            }
          }
          .multilineTextAlignment(.center)
          .frame(maxWidth: .infinity)
          .padding(.top, NessieSpace.s32)
          .padding(.horizontal, NessieSpace.s24)
        }
      }
      .nessieBottomBar { actions }
    }
  }

  @ViewBuilder private var actions: some View {
    switch center.presentation {
    case .ringing:
      NessieButtonRow {
        NessieButton(L("Decline")) { center.decline() }.disabled(center.pending)
        NessieButton(L("Accept"), variant: .primary, isLoading: center.pending) { center.accept() }
      }
    case .retryDecline:
      NessieButtonRow {
        NessieButton(L("Close")) { center.close() }.disabled(center.pending)
        NessieButton(L("Decline"), variant: .primary, isLoading: center.pending) { center.decline() }
      }
    case .open, .missed, .retry:
      NessieButtonRow {
        if center.presentation == .retry {
          NessieButton(L("Accept"), isLoading: center.pending) { center.accept() }
        } else {
          NessieButton(L("Close")) { center.close() }.disabled(center.pending)
        }
        NessieButton(L("Join call"), variant: .primary) { center.join() }.disabled(center.pending)
      }
    }
  }
}

/// Puts the ring screen over whatever the app shows, native or not.
@MainActor
enum CallRingCover {
  private static var palette: ChatPalette {
    PhoneStackHost.current?.palette ?? ChatPalette()
  }

  /// The screen that is on top now, unless it is still arriving or leaving.
  static func topController() -> UIViewController? {
    var top = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows).first(where: \.isKeyWindow)?.rootViewController
    while let next = top?.presentedViewController { top = next }
    guard let top, !top.isBeingPresented, !top.isBeingDismissed, top.viewIfLoaded?.window != nil else {
      return nil
    }
    return top
  }

  static func make(center: CallRingCenter) -> NativeChatSheetController<AnyView> {
    let colors = palette
    let screen = IncomingCallScreen(center: center).environmentObject(colors)
    let host = NativeChatSheetController(
      rootView: AnyView(
        LocalizedChatRoot(palette: colors, content: screen)
          .nessieTheme(colors.conversationTheme)
          .environment(\.nessieStrings, colors.conversationStrings)))
    host.modalPresentationStyle = .overFullScreen
    host.onDismiss = { [weak center] in center?.coverClosed() }
    return host
  }
}

/// Opens the ring screen for a call a push tap named. The part of the app that handles push calls this;
/// nothing else needs the call.
@MainActor
public func openIncomingCall(callID: String, channelID: String) {
  CallRingCenter.shared.present(callID: callID, channelID: channelID)
}
