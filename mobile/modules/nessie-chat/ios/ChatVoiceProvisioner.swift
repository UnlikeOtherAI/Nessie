import SwiftUI
import UIKit

#if canImport(NessieVoiceCall)
import NessieVoiceCall
#endif

/// Provisions and draws agent voice calls.
@MainActor enum ChatVoiceProvisioner {
  /// Starts the last call again, after it failed.
  private(set) static var retry: (() async throws -> Void)?
  private static var retryGeneration: String?

  /// A sign-in or a team ended, and its call with it. Without a generation any call ends.
  static func retire(generation: String? = nil) {
    if generation == nil || retryGeneration == generation {
      retry = nil
      retryGeneration = nil
    }
#if canImport(NessieVoiceCall)
    VoiceCallController.shared.retire(generation: generation)
#endif
  }

  static func clearRetry() {
    retry = nil
    retryGeneration = nil
  }

  static func startCall(api: ChatAPI, context: ConversationContext, agent: ChatValue?) async throws {
#if canImport(NessieVoiceCall)
    let active = VoiceCallController.shared.snapshot()
    if ["connecting", "live", "held", "ending"].contains(active.phase) {
      return
    }
    retry = { try await startCall(api: api, context: context, agent: agent) }
    retryGeneration = api.generation
    do {
      try await provision(api: api, context: context, agent: agent)
      retry = nil
      retryGeneration = nil
    } catch let failure as ChatFailure where failure.status != nil {
      // The server's own sentence is English; its code says the same thing in the person's language.
      throw ChatFailure(message: voiceRefusalText(failure.code) ?? L("Voice calls could not be started right now."))
    }
#else
    throw ChatFailure(message: L("Voice calls could not be started right now."))
#endif
  }

#if canImport(NessieVoiceCall)
  private static func provision(api: ChatAPI, context: ConversationContext, agent: ChatValue?) async throws {
    let key = cacheKey(api: api)
    var installationID = UserDefaults.standard.string(forKey: key) ?? ""
    if installationID.isEmpty {
      installationID = try await registerInstallation(api: api)
      UserDefaults.standard.set(installationID, forKey: key)
    }

    let tokenResponse: ChatValue
    do {
      tokenResponse = try await api.get(
        "/api/v1/messaging/voice/device-token", "POST", ["installationId": installationID])
    } catch let failure as ChatFailure where shouldRecoverInstallation(failure) {
      UserDefaults.standard.removeObject(forKey: key)
      installationID = try await registerInstallation(api: api)
      UserDefaults.standard.set(installationID, forKey: key)
      tokenResponse = try await api.get(
        "/api/v1/messaging/voice/device-token", "POST", ["installationId": installationID])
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
      "generation": api.generation,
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
    // The sign-in or team may have ended while the last answer was on its way.
    guard api.isActive else { throw CancellationError() }
    try await VoiceCallController.shared.start(provisioning: provisioning)
  }
#endif

  private nonisolated static let installationKey = "nessie.voice.installation."

  private static func cacheKey(api: ChatAPI) -> String {
    var baseURL = api.endpoint.absoluteString
    while baseURL.hasSuffix("/") { baseURL.removeLast() }
    return installationKey + "\(baseURL)|\(api.organizationID)|\(api.userID)"
  }

  /// What calls of this person's left to be sent, their words included. Before `PersonStore` forgets the installations.
  nonisolated static func forget(user: String) throws {
#if canImport(NessieVoiceCall)
    for (key, value) in UserDefaults.standard.dictionaryRepresentation()
    where key.hasPrefix(installationKey) && key.contains(user) {
      if let installation = value as? String { try VoiceCallRecords.forget(installation: installation) }
    }
#endif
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

#if canImport(NessieVoiceCall)
/// Both sides of the call as they are said, and the notice that the words are kept.
private struct ChatCallTranscript: View {
  @EnvironmentObject private var palette: ChatPalette
  let snapshot: VoiceCallSnapshot

  private var agent: String { snapshot.agentName?.isEmpty == false ? snapshot.agentName! : L("Agent") }

  var body: some View {
    Text(L("""
      Audio streams directly to the voice provider and is not stored by Nessie. A text transcript is saved in \
      this conversation.
      """))
      .font(.caption2)
      .foregroundStyle(palette.textMuted)
    if snapshot.transcript.isEmpty {
      Text(snapshot.phase == "connecting" ? L("Setting up the line…") : L("Say something to get started."))
        .font(.caption)
        .foregroundStyle(palette.textMuted)
    } else {
      ScrollViewReader { scroll in
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 4) {
            ForEach(Array(snapshot.transcript.enumerated()), id: \.offset) { index, line in
              VStack(alignment: .leading, spacing: 0) {
                Text(line.mine ? L("You") : agent).font(.caption2).foregroundStyle(palette.textMuted)
                Text(line.text).font(.caption).foregroundStyle(palette.text).textSelection(.enabled)
              }
              .id(index)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxHeight: 180)
        .fixedSize(horizontal: false, vertical: snapshot.transcript.count < 4)
        .accessibilityLabel(L("Call transcript"))
        .onChange(of: snapshot.transcript, initial: true) { _, lines in
          scroll.scrollTo(lines.count - 1, anchor: .bottom)
        }
      }
    }
  }
}
#endif

/// Persistent native banner shown above the conversation whenever a voice call is underway.
struct ChatActiveVoiceCallBanner: View {
#if canImport(NessieVoiceCall)
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject private var controller = VoiceCallController.shared

  @State private var retryProblem: String?
  @State private var retrying = false

  private var snapshot: VoiceCallSnapshot { controller.liveSnapshot }
  private var active: Bool { ["connecting", "live", "held", "ending"].contains(snapshot.phase) }

  var body: some View {
    content.onChange(of: snapshot.phase) { _, phase in
      if phase == "connecting" { retryProblem = nil }
    }
  }

  @ViewBuilder private var content: some View {
    if snapshot.phase == "failed" {
      failure
    } else if active {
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
            TimelineView(.periodic(from: .now, by: 1)) { tick in
              Text(phaseText(snapshot.phase) + elapsed(at: tick.date))
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(palette.textMuted)
            }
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
        ChatCallTranscript(snapshot: snapshot)
      }
      .padding(.horizontal, 14)
      .padding(.vertical, 10)
      .background(palette.controlSurface)
      .overlay(alignment: .bottom) {
        Rectangle().fill(palette.divider).frame(height: 0.5)
      }
    }
  }

  /// A refusal the engine can name, else the kind of fault. The engine's English is never shown.
  private var reason: String {
    if let code = snapshot.refusal, let text = voiceRefusalText(code) { return text }
    switch snapshot.fault {
    case "audio": return L("No audio was captured. Check microphone permission and try again.")
    case "connection": return L("The connection was lost and the call ended.")
    case "controller": return L("The call could not be started. Please try again.")
    default: return L("The call could not be started. Please try again.")
    }
  }

  private var failure: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(retryProblem ?? reason).font(.subheadline).foregroundStyle(palette.danger)
      HStack(spacing: 10) {
        if let retry = ChatVoiceProvisioner.retry {
          Button(L("Try again")) { Task { await again(retry) } }.buttonStyle(.bordered).disabled(retrying)
        }
        Button(L("Close")) { controller.dismissFailure() }.buttonStyle(.bordered)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 14)
    .padding(.vertical, 10)
    .background(palette.controlSurface)
  }

  private func again(_ retry: () async throws -> Void) async {
    retrying = true
    retryProblem = nil
    defer { retrying = false }
    do { try await retry() } catch {
      retryProblem = chatProblem(error, fallback: L("The call could not be started. Please try again."))
    }
  }

  private func elapsed(at date: Date) -> String {
    guard let startedAt = snapshot.startedAt else { return "" }
    let seconds = max(0, Int(date.timeIntervalSince1970 - startedAt / 1000))
    return String(format: " · %d:%02d", seconds / 60, seconds % 60)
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
