import NessieUI
import SwiftUI
import UIKit

/// One password behind Show and Copy (docs/secret-management-spec.md → "Showing a secret"). The
/// value lives in this view only, goes when the time the server set runs out or the app leaves
/// the front, and is asked for again each time. Copy never draws it.
struct FamilySafeReveal: View {
  let api: ChatAPI
  let reference: String
  let purpose: String

  private enum Intent { case show, copy }

  @Environment(\.scenePhase) private var scenePhase
  @State private var shown: String?
  @State private var hideAfter = 0
  @State private var busy = false
  @State private var copied = false
  @State private var problem: String?
  @State private var method: String?
  @State private var intent: Intent = .show
  @State private var challenge = ""
  @State private var secondFactor = false
  @State private var proof = ""
  @State private var factor = ""

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    familyText("safe.reveal." + key, values)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(familyText("safe.login.password")).nessieText(.footnote, .inkMuted)
      if let shown {
        NessieCodeBlock(shown)
        NessieNotice(word("hidesItself", ["seconds": String(hideAfter)]))
      }
      NessieButtonRow {
        if shown == nil {
          NessieButton(word("show"), size: .compact, isLoading: busy) { Task { await act(.show) } }
            .accessibilityLabel(word("showLabel", ["login": purpose]))
        } else {
          NessieButton(word("hide"), size: .compact) { self.shown = nil }
            .accessibilityLabel(word("hideLabel", ["login": purpose]))
        }
        NessieButton(word(copied ? "copied" : "copy"), size: .compact, isLoading: busy) {
          Task { await act(.copy) }
        }
        .accessibilityLabel(word("copyLabel", ["login": purpose]))
      }
      .disabled(busy)
      if let problem { NessieNotice(word(problem), tone: .danger) }
    }
    .privacySensitive()
    .nessiePageMargin()
    .nessieSheet(
      word("verify.title"), isPresented: verifying,
      confirm: method == "unavailable"
        ? nil : NessieSheetAction(word("verify.confirm"), disabled: !ready || busy) { Task { await verify() } }
    ) {
      verification.nessiePageMargin()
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
    // Only the value goes: reading a code from the email means leaving the app and coming back.
    .onChange(of: scenePhase) { _, phase in if phase != .active { shown = nil } }
    .onDisappear { shown = nil }
  }

  private var verifying: Binding<Bool> {
    Binding(get: { method != nil }, set: { if !$0 { forget() } })
  }

  private var ready: Bool {
    if method == "password" { return !proof.isEmpty }
    return !challenge.isEmpty && SecretReveal.isCode(proof) && (!secondFactor || SecretReveal.isCode(factor))
  }

  @ViewBuilder private var verification: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieNotice(word(method == "unavailable" ? "verify.unavailable" : "verify.intro"))
      if method == "password" {
        NessieFormField(word("verify.password"), isRequired: true) {
          NessieTextField("", text: $proof, isSecure: true)
            .autocorrectionDisabled().textInputAutocapitalization(.never).textContentType(.password)
        }
      } else if method == "sso_code" {
        NessieNotice(word(challenge.isEmpty ? "verify.codeDescribe" : "verify.codeSent"))
        NessieFormField(word("verify.code"), isRequired: true) {
          NessieTextField("", text: $proof).keyboardType(.numberPad).textContentType(.oneTimeCode)
        }
        if secondFactor {
          NessieFormField(word("verify.authenticator"), isRequired: true) {
            NessieTextField("", text: $factor).keyboardType(.numberPad)
          }
        }
        NessieButton(word("verify.resend")) { Task { await send() } }.disabled(busy)
      }
      if let problem { NessieNotice(word(problem), tone: .danger) }
    }
  }

  private func forget() {
    method = nil
    challenge = ""
    secondFactor = false
    proof = ""
    factor = ""
    problem = nil
  }

  /// The app is in front now; a read that lands behind it shows nothing and copies nothing.
  private var inFront: Bool { api.isActive && UIApplication.shared.applicationState == .active }

  @MainActor private func act(_ asked: Intent) async {
    guard !busy else { return }
    intent = asked
    problem = nil
    copied = false
    busy = true
    defer { busy = false }
    do {
      let read = try await SecretReveal.read(api, reference: reference)
      guard inFront else { return }
      guard let (value, seconds) = read else {
        problem = "failed"
        return
      }
      hideAfter = seconds
      if asked == .show {
        shown = value
      } else {
        // Local to this device, and gone after the time a shown value is shown for.
        SecretPasteboard.copy(value, for: TimeInterval(seconds))
        copied = true
      }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      switch SecretReveal.refusal(error) {
      case .verificationRequired(let named):
        method = named
        if named == "sso_code" { await send() }
      case .rateLimited: problem = "rateLimited"
      case .denied: problem = "denied"
      default: problem = "failed"
      }
    }
  }

  @MainActor private func send() async {
    problem = nil
    proof = ""
    factor = ""
    challenge = ""
    do {
      let sent = try await SecretReveal.sendCode(api)
      guard api.isActive, method == "sso_code" else { return }
      challenge = sent.id
      secondFactor = sent.secondFactor
      if challenge.isEmpty { problem = "verify.failed" }
    } catch {
      guard api.isActive else { return }
      if case .verificationUnavailable = SecretReveal.refusal(error) {
        problem = "verify.unavailable"
      } else {
        problem = "verify.failed"
      }
    }
  }

  @MainActor private func verify() async {
    guard ready, !busy, let method else { return }
    let (given, code) = (proof, secondFactor ? factor : nil)
    proof = ""
    factor = ""
    problem = nil
    busy = true
    do {
      try await SecretReveal.verify(api, method: method, proof: given, challenge: challenge, factor: code)
      busy = false
      guard api.isActive else { return }
      forget()
      await act(intent)
    } catch {
      busy = false
      guard api.isActive else { return }
      if case .wrongProof = SecretReveal.refusal(error) {
        problem = method == "password" ? "verify.wrongPassword" : "verify.wrongCode"
      } else {
        problem = "verify.failed"
      }
    }
  }
}
