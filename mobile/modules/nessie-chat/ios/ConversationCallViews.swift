import NessieUI
import SwiftUI

extension Notification.Name {
  /// A room's call changed, or changes may have been missed.
  static let chatCallChanged = Notification.Name("nessie.chat.callChanged")
}

/// "Ann started a call, Join", above the messages.
@MainActor struct ChatCallBanner: View {
  @Environment(\.openURL) private var openURL
  let call: ConversationCall

  var body: some View {
    if let url = call.url {
      NessieNotice(
        String(format: L("call.startedBy"), call.startedBy.isEmpty ? L("common.unknownUser") : call.startedBy),
        tone: .success
      ) {
        NessieButton(L("Join call"), variant: .primary, size: .compact) { openURL(url) }
      }
      .padding(.horizontal, 16).padding(.vertical, 4)
    }
  }
}

/// The caller's controls: the link, who accepted, declined or missed the call, and ending it.
@MainActor struct ConversationCallerSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.openURL) private var openURL
  @Environment(\.dismiss) private var dismiss
  @ObservedObject var controller: ConversationController
  let callID: String
  let channel: String
  /// The team's call setting, for somebody who may change it; the provider's name leads there.
  let openSetting: (() -> Void)?
  @State private var working = false
  @State private var failed = false
  @State private var copied = false

  var body: some View {
    NavigationStack {
      List {
        if let call = controller.extras.call, call.id == callID { content(call) }
      }
      .scrollContentBackground(.hidden).background(palette.surface)
      .navigationTitle(L("Call started")).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(L("Close")) { dismiss() }.disabled(working) }
    }
    .tint(palette.link)
    .presentationDetents([.medium, .large])
    // The call these controls were raised for is over.
    .onChange(of: controller.extras.call?.id, initial: true) { _, id in if id != callID { dismiss() } }
  }

  @ViewBuilder private func content(_ call: ConversationCall) -> some View {
    let ringing = call.status == "ringing"
    Section {
      Text(via(call.providerName))
        .font(.footnote).foregroundStyle(palette.textMuted).tint(palette.link)
        .environment(\.openURL, OpenURLAction { _ in
          dismiss()
          openSetting?()
          return .handled
        })
      Text(L(ringing ? "call.waitingForResponses" : "call.linkReady")).foregroundStyle(palette.text)
      if let url = call.url {
        Button(L("Join call")) { openURL(url) }
        Button(copied ? L("call.linkCopied") : L("Copy link")) {
          UIPasteboard.general.url = url
          copied = true
        }
      }
    }.listRowBackground(palette.controlSurface)
    Section(L("call.responses")) {
      if call.invites.isEmpty { Text(L("call.noResponses")).foregroundStyle(palette.textMuted) }
      ForEach(call.invites) { invite in
        LabeledContent(
          invite.name.isEmpty ? L("common.unknownUser") : invite.name,
          value: L("call.invite." + (invite.state == "ringing" ? "waiting" : invite.state)))
          .foregroundStyle(palette.text)
      }
    }.listRowBackground(palette.controlSurface)
    if call.canFinish(viewerID: controller.api.userID) {
      Section {
        if failed { Text(L("call.actionError")).font(.footnote).foregroundStyle(palette.danger) }
        Button(
          L(working ? (ringing ? "call.cancelling" : "call.ending") : (ringing ? "call.cancel" : "call.end")),
          role: .destructive, action: { finish(call) }
        ).disabled(working)
      }.listRowBackground(palette.controlSurface)
    }
  }

  private func via(_ provider: String) -> AttributedString {
    var sentence = AttributedString(String(format: L("call.inChannelVia"), channel, provider))
    if openSetting != nil, let name = sentence.range(of: provider, options: .backwards) {
      sentence[name].link = URL(string: "nessie-setting:calls")
      sentence[name].underlineStyle = .single
    }
    return sentence
  }

  private func finish(_ call: ConversationCall) {
    working = true
    failed = false
    Task {
      defer { working = false }
      do {
        try await controller.finishCall(call)
      } catch {
        if !(error is CancellationError) { failed = true }
      }
    }
  }
}
