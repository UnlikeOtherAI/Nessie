import NessieUI
import SwiftUI

/// The composer's dictation on any other field: the microphone, and Cancel while it listens.
struct ChatDictationButton: View {
  @EnvironmentObject private var palette: ChatPalette
  @Bindable var dictation: ChatDictation
  let insert: (String) -> Void

  var body: some View {
    HStack(spacing: NessieSpace.s8) {
      if dictation.active {
        Button { dictation.cancel() } label: {
          NessieIcon(.close, size: .sm)
            .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
        }
        .buttonStyle(.nessieFade)
        .accessibilityLabel(L("Cancel voice recording"))
      }
      record
    }
  }

  private var record: some View {
    Button {
      Task { await dictation.toggle { insert($0) } }
    } label: {
      HStack(spacing: NessieSpace.s4) {
        NessieIcon(dictation.active ? .stop : .microphone, size: .sm)
        if dictation.state == .recording {
          Text(String(format: "%d:%02d", dictation.seconds / 60, dictation.seconds % 60))
            .nessieText(.label, .ink).monospacedDigit()
        } else if dictation.state == .transcribing { ProgressView().controlSize(.mini) }
      }
      .padding(.horizontal, NessieSpace.s12)
      .frame(minHeight: NessieSize.touchTarget)
      .background(palette.controlSurface, in: Capsule())
    }
    .buttonStyle(.nessieFade)
    .accessibilityLabel(L("Dictation"))
    .alert(
      L("Dictation"),
      isPresented: Binding(get: { dictation.question != nil }, set: { if !$0 { dictation.question = nil } }),
      presenting: dictation.question
    ) { question in
      if question.canSetUp { Button(L("Set up dictation")) { Task { await dictation.setUpDevice() } } }
      if question.canUseTeam { Button(L("Use team voice model")) { Task { await dictation.useTeamModel() } } }
      Button(L("Cancel"), role: .cancel) {}
    } message: { _ in Text(L("Local dictation is not ready on this iPhone yet.")) }
  }
}

/// Why dictation did not start or finish, under the field it belongs to.
struct ChatDictationNotice: View {
  let dictation: ChatDictation

  var body: some View {
    if let error = dictation.error {
      NessieNotice(error, tone: .danger) {
        if dictation.needsSettings, let settings = URL(string: UIApplication.openSettingsURLString) {
          NessieLink(L("Open Settings")) { UIApplication.shared.open(settings) }
        }
      }
      .nessiePageMargin()
    }
  }
}

extension View {
  /// A recording stops when its field leaves the screen or the app leaves the front.
  func chatDictationLifetime(_ dictation: ChatDictation, phase: ScenePhase) -> some View {
    onChange(of: phase) { _, now in
      if now != .active { dictation.cancel() }
    }
    .onDisappear { dictation.cancel() }
  }
}

/// What was said, added after what the field already holds, as on the web.
func chatDictatedText(_ current: String, _ words: String) -> String {
  [current, words].map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: " ")
}
