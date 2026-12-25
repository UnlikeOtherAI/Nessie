import NessieUI
import SwiftUI

/// Asks the designer for a change without leaving the page: the words go into this person's own conversation about it,
/// the page changes as it is drawn, and the answer is said over it. The whole conversation is one tap away.
struct DocsDesignAsk: ViewModifier {
  let api: ChatAPI
  let page: DocsPage
  /// The page of the wireframe on screen. An HTML file is one file and has none.
  var path: String?
  @ObservedObject var turn: DocsDesignTurn
  @Binding var isPresented: Bool
  /// Where the answer is said.
  @Binding var toast: NessieToast?
  let navigate: (String) -> Void

  @State private var busy = false
  @State private var failure: String?
  @FocusState private var typing: Bool

  private var isBlank: Bool { turn.words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        docsText("wireframe.edit"), isPresented: $isPresented,
        confirm: NessieSheetAction(docsText("design.send"), disabled: isBlank || busy, isLoading: busy) { send() }
      ) { form }
      .onChange(of: isPresented) { _, shown in
        guard !shown else { return }
        failure = nil
        // Left on, the keyboard would come back over the page when the person returns from the conversation.
        typing = false
      }
      .task(id: turn.question) {
        guard let answer = await turn.follow(api) else { return }
        toast = NessieToast(answer, actionTitle: docsText("design.chat"), duration: 15) { open() }
      }
  }

  private var form: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let failure { NessieNotice(failure, tone: .danger).nessiePageMargin() }
      if let answer = turn.answer { NessieNotice(answer, tone: .info).nessiePageMargin() }
      NessieFormField(
        docsText("design.change"), help: DocsDesignContext(pageId: page.id, isWireframe: page.kind == "package").privacy
      ) {
        NessieTextArea(docsText("design.changeExample"), text: $turn.words, minLines: 3, maxLines: 10)
          .focused($typing)
      }
      .nessiePageMargin()
      NessieSection {
        NessieListRow(docsText("design.wholeChat"), leading: .icon(.message), accessory: .chevron) { open() }
      }
    }
    .task {
      // A sheet that is still coming up does not take the keyboard.
      do { try await Task.sleep(for: .milliseconds(400)) } catch { return }
      typing = true
    }
  }

  private func send() {
    let words = turn.words.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !words.isEmpty else { return }
    act {
      try await DocsDesignChats.ask(api, page: page, words: words, path: path)
      turn.words = ""
      typing = false
      isPresented = false
    }
  }

  private func open() {
    act {
      let address = try await DocsDesignChats.open(api, page: page, path: path)
      typing = false
      isPresented = false
      turn.isReadInChat = true
      navigate(address)
    }
  }

  /// What was typed stays in the sheet, which says what went wrong.
  private func act(_ work: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true
    failure = nil
    Task {
      defer { busy = false }
      do {
        try await work()
      } catch {
        guard api.isActive else { return }
        failure = (error as? ChatFailure)?.message ?? docsText("wireframe.chatError")
        isPresented = true
      }
    }
  }
}
