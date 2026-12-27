import NessieUI
import SwiftUI

/// Pure-SwiftUI local dictation modal built exclusively from `NessieUI` components:
/// Dictate (model setup / progress / record / live transcript), History, and Phone-to-Computer Keyboard.
public struct DictationSheetView: View {
  private enum Tab: String, Hashable { case dictate, history, keyboard }

  @ObservedObject var core: AppCore
  @ObservedObject var dictation: DictationController
  @State private var tab: Tab = .dictate

  public init(core: AppCore) {
    self.core = core
    self.dictation = core.dictation
  }

  public var body: some View {
    let theme = NessieThemeBridge.theme(for: core.chrome.state, locale: core.copy.currentLocale)
    VStack(spacing: 0) {
      NessieTopBar(
        core.copy.native("dictation.title"),
        leading: .close { dictation.sheetPresented = false }
      )
      NessieSegmentedControl(
        core.copy.native("dictation.title"),
        selection: $tab,
        options: [
          NessieOption(.dictate, core.copy.native("dictation.tabDictate")),
          NessieOption(.history, core.copy.native("dictation.tabHistory")),
          NessieOption(.keyboard, core.copy.keyboard("tabTitle")),
        ]
      )
      .nessiePageMargin()
      .padding(.vertical, NessieSpace.s8)

      switch tab {
      case .dictate: dictateTab
      case .history: historyTab
      case .keyboard: PhoneKeyboardView(core: core)
      }
    }
    .nessieTheme(theme)
    .onDisappear {
      dictation.sheetPresented = false
      if dictation.recording { dictation.cancelSheetRecording() }
    }
  }

  private var dictateTab: some View {
    NessieScreen(surface: .grouped) {
      if let err = dictation.errorCode, !err.isEmpty {
        NessieErrorState(err, layout: .inline)
      }

      switch dictation.phase {
      case .unsupported:
        NessieNotice(core.copy.native("dictation.unsupported"), tone: .warning)
          .nessiePageMargin()

      case .missing, .error:
        NessieCard {
          NessieCardHeader(core.copy.native("dictation.setupTitle"))
          Text(core.copy.native("dictation.setupBody"))
            .nessieText(.label, .inkMuted)
          NessieButton(
            core.copy.native("dictation.download"),
            icon: .download,
            variant: .primary,
            fullWidth: true,
            action: { dictation.startDownload() }
          )
        }
        .nessiePageMargin()

      case .downloading:
        NessieCard {
          NessieCardHeader(core.copy.native("dictation.downloading"))
          let ratio = dictation.totalBytes > 0
            ? Double(dictation.downloadedBytes) / Double(dictation.totalBytes) : 0
          NessieProgressBar(value: ratio, label: core.copy.native("dictation.downloading"))
          Text("\(formatMB(dictation.downloadedBytes)) / \(formatMB(dictation.totalBytes))")
            .nessieText(.caption, .inkMuted)
            .monospacedDigit()
        }
        .nessiePageMargin()

      case .checking:
        NessieSpinner(core.copy.native("dictation.verifying"))

      case .ready:
        readyDictationControls
      }
    }
  }

  @ViewBuilder private var readyDictationControls: some View {
    NessieSection {
      NessieSwitchRow(
        core.copy.native("dictation.enableLocal"),
        isOn: Binding(get: { dictation.enabled }, set: { dictation.setEnabled($0) })
      )
      NessieSwitchRow(
        core.copy.native("dictation.keyboardSession"),
        isOn: Binding(
          get: { dictation.keyboardSessionActive },
          set: { on in if on { dictation.startKeyboardSession() } else { dictation.stopKeyboardSession() } }
        )
      )
    }

    VStack(spacing: NessieSpace.s12) {
      if dictation.transcribing {
        NessieSpinner(core.copy.native("dictation.transcribing"))
      } else if dictation.recording {
        NessieButton(
          core.copy.native("dictation.stop"),
          icon: .stop,
          variant: .primary,
          destructive: true,
          fullWidth: true,
          action: { dictation.stopSheetRecording() }
        )
        NessieButton(core.copy.native("dictation.cancel"), variant: .plain) {
          dictation.cancelSheetRecording()
        }
      } else {
        NessieButton(
          core.copy.native("dictation.record"),
          icon: .microphone,
          variant: .primary,
          fullWidth: true,
          action: { dictation.startSheetRecording() }
        )
      }

      if !dictation.transcript.isEmpty {
        NessieCard {
          Text(dictation.transcript)
            .nessieText(.body, .ink)
            .textSelection(.enabled)
          NessieButton(core.copy.native("dictation.copy"), icon: .copy, size: .compact) {
            dictation.copyHistory(dictation.transcript)
          }
        }
      }

      NessieButton(core.copy.native("dictation.removeModel"), variant: .plain, destructive: true) {
        dictation.removeModel()
      }
    }
    .nessiePageMargin()
  }

  private var historyTab: some View {
    NessieScreen(surface: .grouped) {
      if dictation.history.isEmpty {
        NessieEmptyState(core.copy.native("dictation.historyEmpty"), icon: .microphone)
      } else {
        NessieSection {
          ForEach(dictation.history) { item in
            NessieListRow(
              item.text,
              accessory: .chevron,
              titleLines: 3,
              action: { dictation.copyHistory(item.text) }
            )
          }
        }
        NessieButton(
          core.copy.native("dictation.clearHistory"), icon: .trash, variant: .plain, destructive: true
        ) {
          dictation.clearHistory()
        }
        .nessiePageMargin()
      }
    }
  }

  private func formatMB(_ bytes: Int64) -> String {
    String(format: "%.1f MB", Double(bytes) / (1024 * 1024))
  }
}
