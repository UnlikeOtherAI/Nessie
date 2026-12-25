import NessieUI
import SwiftUI

/// Shows or copies a key's value after the person proves it is them. The value lives in this view only, for
/// seconds, and nothing is read until a person asks.
struct AdvancedKeyReveal: View {
  private enum Intent { case show, copy }
  private enum Job { case reveal, send, verify }

  let session: AdminSession
  let reference: String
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

  private var active: Bool {
    !Task.isCancelled && scenePhase == .active && session.active
      && reference.range(of: "^sec_[a-f0-9]{32}$", options: .regularExpression) != nil
  }

  var body: some View {
    AdvancedField(adminText("settings.secrets.value")) {
      if let method { verification(method) } else { controls }
      if let problem { NessieNotice(problem, tone: .danger) }
    }
    .privacySensitive()
    .secretOnScreen(shown != nil || method != nil)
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
      NessieNotice(adminText("settings.secrets.reveal.hidesItself", ["seconds": String(hideAfter)]))
      NessieButton(adminText("settings.secrets.reveal.hide"), variant: .secondary) { self.shown = nil }
    } else {
      NessieButton(adminText("settings.secrets.reveal.show"), variant: .secondary) { start(.show) }
        .disabled(job != nil)
    }
    NessieButton(
      copied ? adminText("settings.secrets.reveal.copied") : adminText("settings.secrets.reveal.copy"),
      variant: .secondary
    ) { start(.copy) }
    .disabled(job != nil)
  }

  @ViewBuilder private func verification(_ method: String) -> some View {
    let password = method == "password"
    if password || method == "sso_code" {
      NessieNotice(adminText("settings.secrets.reveal.verify.intro"))
      if password || !challenge.isEmpty { proofFields(password: password) }
      if !password {
        NessieButton(adminText("settings.secrets.reveal.verify.resend"), variant: .secondary) { job = .send }
          .disabled(job != nil)
      }
      let ready = password ? !proof.isEmpty
        : !challenge.isEmpty && SecretReveal.isCode(proof) && (!secondFactor || SecretReveal.isCode(factor))
      NessieButton(adminText("settings.secrets.reveal.verify.confirm")) { job = .verify }
        .disabled(!ready || job != nil)
    } else {
      NessieNotice(adminText("settings.secrets.reveal.verify.unavailable"))
    }
    NessieButton(adminText("settings.common.cancel"), variant: .secondary) { reset() }
  }

  @ViewBuilder private func proofFields(password: Bool) -> some View {
    NessieFormField(
      password
        ? adminText("settings.secrets.reveal.verify.password") : adminText("settings.secrets.reveal.verify.code"),
      isRequired: true, help: password ? nil : adminText("settings.secrets.reveal.verify.codeSent")
    ) {
      NessieTextField("", text: $proof, isSecure: true)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
        .keyboardType(password ? .default : .numberPad)
    }
    if secondFactor {
      NessieFormField(adminText("settings.secrets.reveal.verify.authenticator"), isRequired: true) {
        NessieTextField("", text: $factor, isSecure: true).keyboardType(.numberPad)
      }
    }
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
      case .send: try await send()
      case .verify: try await verify()
      case .reveal: try await reveal()
      }
    } catch {
      guard active else { return }
      job = nil
      refused(error, during: action)
    }
  }

  private func refused(_ error: Error, during action: Job) {
    switch SecretReveal.refusal(error) {
    case .verificationRequired(let next) where action == .reveal:
      shown = nil
      method = next
      if next == "sso_code" { job = .send }
    case .wrongProof:
      problem = method == "password"
        ? adminText("settings.secrets.reveal.verify.wrongPassword")
        : adminText("settings.secrets.reveal.verify.wrongCode")
    case .verificationUnavailable: problem = adminText("settings.secrets.reveal.verify.unavailable")
    case .rateLimited: problem = adminText("settings.secrets.reveal.rateLimited")
    case .denied:
      shown = nil
      problem = adminText("settings.secrets.reveal.denied")
    default:
      problem = action == .reveal
        ? adminText("settings.secrets.reveal.failed") : adminText("settings.secrets.reveal.verify.failed")
    }
  }

  @MainActor private func send() async throws {
    proof = ""
    factor = ""
    challenge = ""
    let sent = try await SecretReveal.sendCode(session.api)
    guard active else { return }
    challenge = sent.id
    secondFactor = sent.secondFactor
    if challenge.isEmpty { problem = adminText("settings.secrets.reveal.verify.failed") }
    job = nil
  }

  @MainActor private func verify() async throws {
    let (given, code) = (proof, secondFactor ? factor : nil)
    proof = ""
    factor = ""
    try await SecretReveal.verify(
      session.api, method: method, proof: given, challenge: challenge, factor: code)
    guard active else { return }
    method = nil
    challenge = ""
    secondFactor = false
    job = .reveal
  }

  @MainActor private func reveal() async throws {
    let read = try await SecretReveal.read(session.api, reference: reference)
    guard active else { return }
    defer { job = nil }
    guard let (value, seconds) = read else {
      problem = adminText("settings.secrets.reveal.failed")
      return
    }
    if intent == .show {
      hideAfter = min(seconds, 30)
      shown = value
    } else if intent == .copy {
      SecretPasteboard.copy(value)
      copied = true
    }
    intent = nil
  }
}
