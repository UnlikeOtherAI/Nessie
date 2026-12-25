import NessieUI
import SwiftUI

/// The conversation something is made from: its mailbox, its folder and itself.
struct MailBridgeSource {
  let api: ChatAPI
  let mailbox: ChatPath.MailAccountRouteRef
  let thread: String
  let folder: String?

  func post(_ bridge: String, _ fields: [String: Any]) async throws -> ChatValue {
    var body = fields
    if let folder, !folder.isEmpty { body["folder"] = folder }
    return try await api.get(MailEndpoint.thread(mailbox, thread, folder: nil) + "/" + bridge, "POST", body)
  }
}

/// What was made from an email, and where it opens.
struct MailBridgeResult: Equatable {
  let sentence: String
  let action: String
  let path: String

  init(_ title: String, _ name: String, action: String, path: String) {
    sentence = name.isEmpty ? title : title + ": " + name
    self.action = action
    self.path = path
  }
}

/// The words of one bridge: what it is called, the question before something personal is shared, and
/// why it was refused.
struct MailBridgeWords {
  let title: String
  let submit: String
  let confirmCode: String
  let confirmTitle: String
  let confirmBody: String
  let confirmAction: String
  let failure: String
  var refusals: [String: String] = [:]

  func refusal(_ error: Error) -> String {
    (error as? ChatFailure).flatMap { refusals[$0.code] } ?? chatFormRefusal(error, fallback: failure)
  }
}

/// The form every bridge is: its fields, then the request. The server asks before it shares what comes
/// from a personal mailbox, and the same request is sent again only when the person agrees.
struct MailBridgeForm<Fields: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let words: MailBridgeWords
  let ready: Bool
  let send: (_ confirmed: Bool) async throws -> MailBridgeResult
  let made: (MailBridgeResult) -> Void
  @ViewBuilder let fields: () -> Fields
  @State private var busy = false
  @State private var asking = false
  @State private var error: String?

  var body: some View {
    NessieSheetScaffold(
      words.title,
      confirm: NessieSheetAction(words.submit, disabled: !ready || busy, isLoading: busy) { submit(false) },
      onClose: { dismiss() }, content: {
        if let error { NessieNotice(error, tone: .danger).nessiePageMargin() }
        fields()
      })
    .disabled(busy)
    .nessieConfirm(
      words.confirmTitle, isPresented: $asking, message: words.confirmBody, confirmTitle: words.confirmAction,
      cancelTitle: L("Cancel"), destructive: false) { submit(true) }
    .nessieAppearance(palette)
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .presentationBackground { palette.surface }
    .interactiveDismissDisabled(busy)
  }

  private func submit(_ confirmed: Bool) {
    guard !busy else { return }
    busy = true
    error = nil
    Task {
      defer { busy = false }
      do {
        let result = try await send(confirmed)
        made(result)
        dismiss()
      } catch let failure as ChatFailure where !confirmed && failure.code == words.confirmCode {
        asking = true
      } catch { self.error = words.refusal(error) }
    }
  }
}

/// A choice that has to be read first: while it loads, when it could not be read, and when there is nothing.
struct MailBridgeChoice: View {
  let label: String
  @Binding var selection: String?
  /// Nil until read.
  let options: [NessieOption<String>]?
  /// What to say when they could not be read.
  let failure: String?
  let empty: String
  let retry: () -> Void

  var body: some View {
    if let failure {
      NessieErrorState(failure, layout: .inline, retry: retry)
    } else if let options {
      if options.isEmpty {
        NessieNotice(empty, tone: .warning).nessiePageMargin()
      } else {
        NessieFormField(label) { NessieSelect(label, selection: $selection, options: options) }.nessiePageMargin()
      }
    } else { NessieSpinner() }
  }
}
