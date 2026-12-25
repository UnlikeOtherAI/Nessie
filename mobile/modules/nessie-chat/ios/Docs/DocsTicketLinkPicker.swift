import NessieUI
import SwiftUI

/// Finds a document to link. When this board's people cannot read it, a copy is offered and explained first.
struct DocsTicketLinkPicker: View {
  let api: ChatAPI
  let taskID: String
  /// True when the ticket's documents changed.
  let done: (Bool) -> Void

  private struct Refused {
    let page: ChatValue
    let destination: ChatValue
  }

  @State private var query = ""
  @State private var refused: Refused?
  @State private var busy = false
  @State private var copying = false
  @State private var problem: String?

  private var needle: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    if let problem { NessieNotice(problem, tone: .warning).nessiePageMargin() }
    if let refused {
      NessieNotice(docsText("ticket.noBoardAccess"), tone: .warning).nessiePageMargin()
      NessieNotice(docsText("ticket.copyWarning", ["name": refused.page["title"].text])).nessiePageMargin()
      NessieButton(
        docsText(copying ? "ticket.copying" : "ticket.makeCopy"), variant: .primary, fullWidth: true,
        isLoading: busy
      ) { Task { await copy(refused) } }
      .disabled(busy)
      .nessiePageMargin()
    } else {
      NessieSearchField(text: $query, placeholder: docsText("ticket.selectDocument"))
        .nessiePageMargin()
      if needle.isEmpty {
        DocsTicketBrowser(api: api, disabled: busy) { page in Task { await link(page) } }
      } else {
        DocsSearchResults(api: api, query: needle) { page in Task { await link(page) } }
      }
    }
    NessieButton(docsText("ticket.cancelLink"), variant: .plain, fullWidth: true) { done(false) }
      .disabled(busy)
  }

  @MainActor private func link(_ page: ChatValue) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      if let destination = try await DocsTicketAPI.link(api, taskID: taskID, pageID: page.id) {
        refused = Refused(page: page, destination: destination)
      } else {
        done(true)
      }
    } catch {
      problem = docsText("ticket.linkError")
    }
  }

  @MainActor private func copy(_ refused: Refused) async {
    guard !busy else { return }
    busy = true
    defer {
      busy = false
      copying = false
    }
    do {
      if let job = try await DocsTicketAPI.copy(api, pageID: refused.page.id, to: refused.destination) {
        copying = true
        var state = try await DocsAPI.transferState(api, id: job)
        while !state.finished {
          try await Task.sleep(for: .seconds(2))
          state = try await DocsAPI.transferState(api, id: job)
        }
        guard state.status == "done" else {
          problem = docsText("ticket.copyError")
          return
        }
      }
      done(true)
    } catch is CancellationError {
      return
    } catch {
      problem = error is ChatFailure ? DocsAPI.moveRefusal(error) : docsText("ticket.copyError")
    }
  }
}
