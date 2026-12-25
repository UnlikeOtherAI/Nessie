import NessieUI
import SwiftUI

/// Words this device still holds for a document: they are offered back, and dropping them is asked about first.
struct DocsDraftOffer: View {
  let api: ChatAPI
  let draft: DocsDraft
  let page: DocsPage
  /// False when this person cannot write the document now; the words are then shown to be copied out.
  let restorable: Bool
  let restore: () -> Void
  let discard: () -> Void

  private enum Question { case discard, replace }
  @State private var question = Question.discard
  @State private var asking = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieNotice(message, title: docsText("held.title"), tone: .warning) {
        HStack(spacing: NessieSpace.s8) {
          if restorable {
            NessieButton(docsText("held.restore"), variant: .primary) {
              if moved { ask(.replace) } else { restore() }
            }
          }
          NessieButton(docsText("held.discard"), variant: .secondary) { ask(.discard) }
        }
      }
      .nessiePageMargin()
      if !restorable { words }
    }
    .nessieConfirm(
      docsText(question == .discard ? "held.discardTitle" : "held.replaceTitle"), isPresented: $asking,
      message: docsText(question == .discard ? "held.discardBody" : "held.replaceBody"),
      confirmTitle: docsText(question == .discard ? "held.discard" : "held.restore"),
      cancelTitle: docsText("action.cancel")
    ) {
      if question == .discard { discard() } else { restore() }
    }
  }

  private var words: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if let title = draft.title { NessieCardHeader(title).nessiePageMargin() }
      if let summary = draft.summary { NessieNotice(summary, tone: .info).nessiePageMargin() }
      if let body = draft.body {
        DocsBlocksView(blocks: DocsContent.read(body).blocks, api: api, open: { _ in }).nessiePageMargin()
      }
    }
  }

  private var moved: Bool { page.revision != draft.revision }

  private var message: String {
    var line = draft.standing(moved: moved, theirs: page.updatedAt)
    if !restorable { line += " " + docsText("held.readOnly") }
    return line
  }

  private func ask(_ next: Question) {
    question = next
    asking = true
  }
}

extension DocsDraft {
  /// Whose words are newer: these, or the saved document's.
  func standing(moved: Bool, theirs updatedAt: String) -> String {
    let mine = writtenAt.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
    let values = ["mine": mine, "theirs": DevTime.dateTime(updatedAt)]
    guard moved else { return docsText("held.same", values) }
    let newer = chatDate(updatedAt).map { $0 > writtenAt } ?? false
    return docsText(newer ? "held.serverNewer" : "held.yoursNewer", values)
  }
}
