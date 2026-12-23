import NessieUI
import SwiftUI
import UIKit

/// A kept secret on the admin's Security sheet: shown and copied through `KeyReveal`, and only
/// while that sheet still lists it.
struct AdminKeyReveal: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item

  var body: some View {
    KeyReveal(api: api, reference: item.id, label: item.label ?? "", word: { item.words?[$0] ?? "" }) {
      api.isAdminPage && api.path.split(separator: "?").first == "/admin/security"
        && api.adminScreen?.screen.sheet?.items.contains { $0.id == item.id && $0.kind == .keyReveal } == true
    }
  }
}

/// Show and Copy for one kept secret. The shown value lives in this view only: the screen holds
/// the opaque reference and translated labels, and no read happens until a person taps Show or
/// Copy. The server may ask the person to sign in again first; that step is drawn here too.
struct KeyReveal: View {
  let api: ChatAPI
  /// The secret's opaque reference (`sec_…`).
  let reference: String
  let label: String
  /// The screen's own translated words for this control, by name (`show`, `copy`, `denied`…).
  let word: (String) -> String
  /// Whether the screen showing this control still stands.
  let stands: () -> Bool
  @Environment(\.scenePhase) private var scenePhase
  @State private var intent: Intent?
  @State private var job: Job?
  @State private var method: String?
  @State private var challenge = ""
  @State private var secondFactor = false
  @State private var proof = ""
  @State private var factor = ""
  @State private var shown: String?
  @State private var hideAfter = 0
  @State private var problem: String?
  @State private var copied = false

  private enum Intent { case show, copy }
  private enum Job { case reveal, send, verify }
  private let root = "/api/v1/workflows/secrets/"

  private var active: Bool {
    !Task.isCancelled && scenePhase == .active && api.isActive
      && reference.range(of: "^sec_[a-f0-9]{32}$", options: .regularExpression) != nil && stands()
  }

  var body: some View {
    NessieFormField(label) {
      if let method {
        verification(method)
      } else {
        controls
      }
      if let problem { NessieNotice(word(problem), tone: .danger) }
    }
    .privacySensitive()
    .nessiePageMargin()
    .task(id: job) {
      guard let job, active else { return }
      await perform(job)
    }
    .task(id: shown != nil) {
      guard shown != nil else { return }
      try? await Task.sleep(for: .seconds(hideAfter))
      if !Task.isCancelled { shown = nil }
    }
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(for: .milliseconds(1_800))
      if !Task.isCancelled { copied = false }
    }
    .onChange(of: scenePhase) { _, next in if next != .active { reset() } }
    .onDisappear { reset() }
  }

  @ViewBuilder private var controls: some View {
    if let shown {
      NessieCodeBlock(shown)
      NessieNotice(word("hidesItself").replacingOccurrences(of: "{{seconds}}", with: String(hideAfter)))
    }
    NessieButtonRow {
      if shown != nil {
        NessieButton(word("hide"), variant: .secondary) { self.shown = nil }
      } else {
        NessieButton(word("show"), variant: .secondary) { start(.show) }
          .disabled(job != nil)
      }
      NessieButton(word(copied ? "copied" : "copy"), variant: .secondary) { start(.copy) }
        .disabled(job != nil)
    }
  }

  @ViewBuilder private func verification(_ method: String) -> some View {
    let password = method == "password"
    NessieNotice(word(method == "unavailable" ? "unavailable" : "intro"))
    if password || method == "sso_code" {
      if password || !challenge.isEmpty {
        NessieFormField(word(password ? "password" : "code"), isRequired: true) {
          NessieTextField("", text: $proof, isSecure: true)
            .autocorrectionDisabled().textInputAutocapitalization(.never)
            .keyboardType(password ? .default : .numberPad)
        }
        if secondFactor {
          NessieFormField(word("authenticator"), isRequired: true) {
            NessieTextField("", text: $factor, isSecure: true).keyboardType(.numberPad)
          }
        }
      }
      if !password {
        NessieButton(word("resend"), variant: .secondary) { job = .send }.disabled(job != nil)
      }
      let ready = password ? !proof.isEmpty
        : !challenge.isEmpty && validCode(proof) && (!secondFactor || validCode(factor))
      NessieButton(word("confirm")) { job = .verify }.disabled(!ready || job != nil)
    }
    NessieButton(word("cancel"), variant: .secondary) { reset() }
  }

  private func validCode(_ text: String) -> Bool {
    text.utf8.count == 6 && text.utf8.allSatisfy { (48...57).contains($0) }
  }

  private func start(_ intent: Intent) {
    guard active, job == nil else { return }
    self.intent = intent
    copied = false
    job = .reveal
  }

  private func reset() {
    intent = nil
    job = nil
    method = nil
    challenge = ""
    secondFactor = false
    proof = ""
    factor = ""
    problem = nil
    shown = nil
    copied = false
  }

  @MainActor private func perform(_ action: Job) async {
    problem = nil
    do {
      switch action {
      case .send:
        proof = ""
        factor = ""
        challenge = ""
        let data = try await api.get(root + "reveal-verification/challenge", "POST", [:])
        guard active else { return }
        challenge = data["challengeId"].text
        secondFactor = data["twoFactorRequired"].yes
        if challenge.isEmpty { problem = "verificationFailed" }
        job = nil
      case .verify:
        try await verify()
      case .reveal:
        try await reveal()
      }
    } catch {
      guard active else { return }
      let failure = error as? ChatFailure
      job = nil
      switch failure?.code {
      case "SECRET_REVEAL_VERIFICATION_REQUIRED" where action == .reveal:
        shown = nil
        let next = failure?.details["method"].text
        method = next == "password" || next == "sso_code" ? next : "unavailable"
        if method == "sso_code" { job = .send }
      case "SECRET_REVEAL_VERIFICATION_FAILED": problem = method == "password" ? "wrongPassword" : "wrongCode"
      case "SECRET_REVEAL_VERIFICATION_UNAVAILABLE": problem = "unavailable"
      case "SECRET_REVEAL_RATE_LIMITED": problem = "rateLimited"
      case "SECRET_REVEAL_DENIED", "SECRET_REVEAL_PERSON_ONLY", "SUPERVISED_MEMBER",
        "SECRET_NOT_FOUND", "SECRET_NOT_ACTIVE":
        shown = nil
        problem = "denied"
      default: problem = action == .reveal ? "failed" : "verificationFailed"
      }
    }
  }

  @MainActor private func verify() async throws {
    var verification = ["challengeId": challenge, "code": proof]
    if secondFactor { verification["twoFactorCode"] = factor }
    let body: [String: Any] = method == "password" ? ["currentPassword": proof] : ["verification": verification]
    proof = ""
    factor = ""
    try await api.get(root + "reveal-verification", "POST", body)
    guard active else { return }
    method = nil
    challenge = ""
    secondFactor = false
    job = .reveal
  }

  @MainActor private func reveal() async throws {
    let data = try await api.get(root + reference + "/reveal", "POST", [:])
    guard active else { return }
    defer { job = nil }
    let seconds = data["hideAfterSeconds"].count
    guard case .string(let value) = data["value"], seconds > 0 else { problem = "failed"; return }
    if intent == .show {
      hideAfter = min(seconds, 30)
      shown = value
    } else if intent == .copy {
      UIPasteboard.general.setItems([["public.utf8-plain-text": value]], options: [
        .localOnly: true, .expirationDate: Date().addingTimeInterval(1_800)
      ])
      copied = true
    }
    intent = nil
  }
}

/// Issue the one-time value inside the visible trigger sheet. It never enters the screen snapshot.
struct AdminWebhookSecret: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  @Environment(\.scenePhase) private var scenePhase
  @State private var requested = false
  @State private var value: String?
  @State private var failed = false
  @State private var copied = false

  private func word(_ key: String) -> String { item.words?[key] ?? "" }

  private var active: Bool {
    !Task.isCancelled && scenePhase == .active && api.isActive && api.isAdminPage
      && UUID(uuidString: item.id) != nil
      && api.path.split(separator: "?").first.map(String.init) == "/admin/automations/triggers/" + item.id
      && api.adminScreen?.screen.sheet?.items.contains { $0.id == item.id && $0.kind == .webhookSecret } == true
  }

  var body: some View {
    NessieFormField(item.label ?? "") {
      if let value {
        NessieCodeBlock(value)
        NessieButton(word(copied ? "copied" : "copy"), variant: .secondary) {
          guard active else { return }
          UIPasteboard.general.setItems([["public.utf8-plain-text": value]], options: [
            .localOnly: true, .expirationDate: Date().addingTimeInterval(1_800)
          ])
          copied = true
        }
      } else {
        if failed { NessieNotice(word("failed"), tone: .danger) }
        NessieButton(word("issue")) {
          guard active, !busy else { return }
          busy = true
          failed = false
          requested = true
        }.disabled(busy)
      }
    }
    .privacySensitive()
    .nessiePageMargin()
    .task(id: requested) {
      guard requested else { return }
      defer {
        busy = false
        requested = false
      }
      guard active else { return }
      do {
        let result = try await api.get("/api/v1/workflows/triggers/" + item.id + "/webhook-secret", "POST", [:])
        guard active else { return }
        guard case .string(let secret) = result["secret"], !secret.isEmpty else { failed = true; return }
        value = secret
      } catch {
        if active { failed = true }
      }
    }
    .onChange(of: scenePhase) { _, phase in if phase != .active { clear() } }
    .onDisappear { clear() }
  }

  private func clear() {
    value = nil
    copied = false
    requested = false
    busy = false
  }
}
