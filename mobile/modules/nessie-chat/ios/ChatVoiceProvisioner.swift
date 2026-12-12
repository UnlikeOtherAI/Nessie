import SwiftUI
import UIKit

#if canImport(NessieVoiceCall)
import NessieVoiceCall
#endif

/// Directly provisions and renders native agent voice calls without delegating to the WebView.
@MainActor enum ChatVoiceProvisioner {
  static func startCall(api: ChatAPI, context: ConversationContext, agent: ChatValue?) async throws {
#if canImport(NessieVoiceCall)
    let active = VoiceCallController.shared.snapshot()
    if ["connecting", "live", "held", "ending"].contains(active.phase) {
      return
    }
    let key = cacheKey(api: api)
    var installationID = UserDefaults.standard.string(forKey: key) ?? ""
    if installationID.isEmpty {
      installationID = try await registerInstallation(api: api)
      UserDefaults.standard.set(installationID, forKey: key)
    }

    let tokenResponse: ChatValue
    do {
      tokenResponse = try await api.get("/api/v1/messaging/voice/device-token", "POST", ["installationId": installationID])
    } catch let failure as ChatFailure where shouldRecoverInstallation(failure) {
      UserDefaults.standard.removeObject(forKey: key)
      installationID = try await registerInstallation(api: api)
      UserDefaults.standard.set(installationID, forKey: key)
      tokenResponse = try await api.get("/api/v1/messaging/voice/device-token", "POST", ["installationId": installationID])
    }

    let token = tokenResponse["token"].text
    let expiresAt = tokenResponse["expiresAt"].text
    let refreshAfter = tokenResponse["refreshAfter"].text
    let resolvedInstallID = tokenResponse["installationId"].text.isEmpty
      ? installationID : tokenResponse["installationId"].text
    guard !token.isEmpty, !expiresAt.isEmpty, !refreshAfter.isEmpty, !resolvedInstallID.isEmpty else {
      throw ChatFailure(message: L("Voice calls could not be started right now."))
    }

    var baseURL = api.endpoint.absoluteString
    while baseURL.hasSuffix("/") { baseURL.removeLast() }

    var provisioning: [String: Any] = [
      "ownerKey": "native-chat:\(context.channel.id):\(context.thread)",
      "token": token,
      "tokenExpiresAt": expiresAt,
      "refreshAfter": refreshAfter,
      "installationId": resolvedInstallID,
      "apiBaseUrl": baseURL,
    ]
    let agentLabel = agent?.label.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if !agentLabel.isEmpty {
      provisioning["agentName"] = agentLabel
    }
    if let agentID = agent?.id, UUID(uuidString: agentID) != nil, UUID(uuidString: context.thread) != nil {
      provisioning["agentId"] = agentID
      provisioning["threadId"] = context.thread
    }
    try await VoiceCallController.shared.start(provisioning: provisioning)
#else
    throw ChatFailure(message: L("Voice calls could not be started right now."))
#endif
  }

  private static func cacheKey(api: ChatAPI) -> String {
    var baseURL = api.endpoint.absoluteString
    while baseURL.hasSuffix("/") { baseURL.removeLast() }
    return "nessie.voice.installation.\(baseURL)|\(api.organizationID)|\(api.userID)"
  }

  private static func registerInstallation(api: ChatAPI) async throws -> String {
    let rawLabel = UIDevice.current.model.trimmingCharacters(in: .whitespacesAndNewlines)
    let label = String((rawLabel.isEmpty ? "iPhone" : rawLabel).prefix(120))
    let record = try await api.get("/api/v1/messaging/voice/installations", "POST", [
      "platform": "ios",
      "label": label,
    ])
    guard UUID(uuidString: record.id) != nil else {
      throw ChatFailure(message: L("Voice calls could not be started right now."))
    }
    return record.id
  }

  private static func shouldRecoverInstallation(_ failure: ChatFailure) -> Bool {
    failure.status == 404
      || failure.code == "VOICE_INSTALLATION_NOT_FOUND"
      || failure.code == "VOICE_INSTALLATION_REVOKED"
  }
}

/// Persistent native banner shown above the conversation whenever a voice call is underway.
struct ChatActiveVoiceCallBanner: View {
#if canImport(NessieVoiceCall)
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject private var controller = VoiceCallController.shared

  private var snapshot: VoiceCallSnapshot { controller.liveSnapshot }
  private var active: Bool { ["connecting", "live", "held", "ending"].contains(snapshot.phase) }

  var body: some View {
    if active {
      VStack(alignment: .leading, spacing: 6) {
        HStack(spacing: 10) {
          Image(systemName: snapshot.assistantSpeaking ? "waveform" : "phone.fill")
            .foregroundStyle(palette.contentOnAccent)
            .frame(width: 28, height: 28)
            .background(palette.contentAccent, in: Circle())
          VStack(alignment: .leading, spacing: 2) {
            Text(snapshot.agentName?.isEmpty == false ? snapshot.agentName! : L("Voice call"))
              .font(.subheadline.weight(.semibold))
              .foregroundStyle(palette.text)
            Text(phaseText(snapshot.phase))
              .font(.caption)
              .foregroundStyle(palette.textMuted)
          }
          Spacer()
          if let ownerKey = snapshot.ownerKey {
            Button {
              Task { await controller.setMuted(!snapshot.muted, ownerKey: ownerKey) }
            } label: {
              Image(systemName: snapshot.muted ? "mic.slash.fill" : "mic.fill")
                .frame(width: 36, height: 36)
            }
            .buttonStyle(.bordered)
            .accessibilityLabel(snapshot.muted ? L("Unmute") : L("Mute"))

            Button(role: .destructive) {
              Task { await controller.end(ownerKey: ownerKey) }
            } label: {
              Image(systemName: "phone.down.fill")
                .frame(width: 36, height: 36)
            }
            .buttonStyle(.borderedProminent)
            .tint(palette.danger)
            .accessibilityLabel(L("End call"))
          }
        }
        let caption = snapshot.liveAssistantText.trimmingCharacters(in: .whitespacesAndNewlines)
        if !caption.isEmpty {
          Text(caption)
            .font(.caption)
            .foregroundStyle(palette.textMuted)
            .lineLimit(2)
        }
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 10)
      .background(palette.controlSurface)
      .overlay(alignment: .bottom) {
        Rectangle().fill(palette.divider).frame(height: 0.5)
      }
    }
  }

  private func phaseText(_ phase: String) -> String {
    switch phase {
    case "connecting": return L("Connecting…")
    case "live": return L("Call in progress")
    case "held": return L("Call on hold")
    case "ending": return L("Ending call…")
    default: return ""
    }
  }
#else
  var body: some View { EmptyView() }
#endif
}
