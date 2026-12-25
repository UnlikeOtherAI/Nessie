import NessieUI
import SwiftUI

/// One link of an eval: what it is called and where it leads.
struct TicketEvalLink: Identifiable {
  /// The same while the link is edited, whatever its words become.
  let id: String
  var title: String
  var url: String

  init(id: String = UUID().uuidString, title: String, url: String) {
    self.id = id
    self.title = title
    self.url = url
  }

  /// The record's link: an empty name shows the address itself.
  init(_ link: ChatValue) {
    let address = link["url"].text
    self.init(title: link["label"].text.isEmpty ? address : link["label"].text, url: address)
  }

  /// The link as the server keeps it: a name may be empty, an address may not.
  var wire: [String: String] { ["label": title == url ? "" : title, "url": url] }
}

/// Where an eval's link may lead: a path inside Nessie or a web address, the server's own rule.
enum TicketEvalRule {
  static func valid(_ value: String) -> Bool {
    if value.isEmpty || value.count > 2000 || value.contains(where: { $0.isWhitespace || $0.asciiValue == 0x7f }) {
      return false
    }
    if value.hasPrefix("/") { return !value.hasPrefix("//") && !value.hasPrefix("/\\") }
    guard let parts = URLComponents(string: value), let scheme = parts.scheme?.lowercased(),
      ["https", "http"].contains(scheme), let host = parts.host, !host.isEmpty else { return false }
    return true
  }

  /// A path inside Nessie opens in the app; anything else is a web address.
  static func isPath(_ value: String) -> Bool { value.hasPrefix("/") && valid(value) }
}

/// How a ticket is judged done: ordered tick boxes (docs/standards/ticket-activity.md). Ticking is
/// information only, and the board prints the share ticked under the ticket's priority bars.
struct TicketEvalsSection: View {
  @ObservedObject var store: TicketStore
  @Environment(\.openURL) private var openURL
  /// What the editor is making or changing: an eval's record, or one with no id yet.
  @State private var editing: ChatValue?

  private var evals: [ChatValue] { (store.evals ?? .null)["evals"].items }
  private var editable: Bool { store.editable && !store.writing }

  var body: some View {
    NessieSection(ticketsText("evals.title")) {
      if store.evals == nil, store.readFailed("evals") {
        NessieErrorState(ticketsText("evals.loadError"), layout: .inline) { Task { await store.readEvals() } }
      } else if store.evals == nil {
        NessieSpinner()
      } else if evals.isEmpty {
        NessieEmptyState(ticketsText("evals.empty"), icon: .checklist)
      } else {
        ForEach(Array(evals.enumerated()), id: \.element.id) { index, eval in
          row(eval, first: index == 0, last: index == evals.count - 1)
        }
      }
      if editable {
        NessieListRow(ticketsText("evals.add"), leading: .icon(.plus, tone: .accent)) {
          editing = .object(["title": .string(""), "description": .string(""), "links": .array([])])
        }
      }
    }
    .nessieSheet(
      editing?["id"].text.isEmpty == false ? editing?["title"].text ?? "" : ticketsText("evals.newEval"),
      isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }),
      size: .medium
    ) {
      TicketEvalEditor(store: store, eval: editing ?? .null) { editing = nil }
    }
  }

  private func row(_ eval: ChatValue, first: Bool, last: Bool) -> some View {
    let links = eval["links"].items.map(TicketEvalLink.init)
    let detail = projectsDetails(
      eval["description"].text.isEmpty && links.isEmpty ? ticketsText("evals.noDetails") : nil,
      method(eval["liveVerification"]))
    return HStack(spacing: NessieSpace.s0) {
      NessieChoiceRow(eval["title"].text, detail: detail, kind: .multiple, isSelected: eval["checked"].yes) {
        guard editable else { return }
        Task { await store.editEval(["action": "update", "evalId": eval.id, "checked": !eval["checked"].yes]) }
      }
      .disabled(!editable)
      if editable {
        NessieMoreButton(sections: [links.map { link in NessieMenuItem(id: link.id, link.title) { open(link) } },
                                    menu(eval, first: first, last: last)])
          .padding(.trailing, NessieSpace.s8)
          .disabled(store.writing)
      }
    }
    .contextMenu {
      ForEach(links) { link in
        Button(link.title) { open(link) }
      }
    }
  }

  private func open(_ link: TicketEvalLink) {
    if TicketEvalRule.isPath(link.url), let route = store.onOpenRoute {
      route(link.url)
    } else if let url = URL(string: link.url), ["https", "http"].contains(url.scheme ?? "") {
      openURL(url)
    }
  }

  private func menu(_ eval: ChatValue, first: Bool, last: Bool) -> [NessieMenuItem] {
    let name = eval["title"].text
    var items: [NessieMenuItem] = [NessieMenuItem(id: "evals.edit", ticketsText("evals.edit")) { editing = eval }]
    if !first {
      let up = ticketsText("evals.moveUp", ["title": name])
      items.append(NessieMenuItem(id: "evals.up", up) { Task { await store.moveEval(eval.id, up: true) } })
    }
    if !last {
      let down = ticketsText("evals.moveDown", ["title": name])
      items.append(NessieMenuItem(id: "evals.down", down) { Task { await store.moveEval(eval.id, up: false) } })
    }
    let remove = ticketsText("evals.removeNamed", ["title": name])
    items.append(NessieMenuItem(id: "evals.remove", remove, destructive: true) {
      Task { await store.editEval(["action": "remove", "evalId": eval.id]) }
    })
    return items
  }

  /// What an eval's live check is, in a word; nothing for a tick box a person ticks.
  private func method(_ declaration: ChatValue) -> String? {
    switch declaration["method"].text {
    case "http_get": return ticketsText("verification.evalHttp")
    case "sandbox_ticket": return ticketsText("verification.evalSandbox")
    case "observed_flow": return ticketsText("verification.evalObserved")
    default: return nil
    }
  }
}

/// Every change to a ticket's evals goes through one body (`EditTaskEvalsBody`): add, update,
/// reorder and remove. The answer is the evals as they stand.
extension TicketStore {
  @discardableResult
  func editEval(_ change: [String: Any]) async -> Bool {
    await write(ticketsText("evals.saveError")) {
      evals = try await api.get(taskPath + "/evals", "PATCH", change)
    }
  }

  /// A step up or down the order; the answer is the evals as they stand.
  func moveEval(_ id: String, up: Bool) async {
    let order = (evals ?? .null)["evals"].items.map(\.id)
    guard let from = order.firstIndex(of: id), order.indices.contains(from + (up ? -1 : 1)) else { return }
    var reordered = order
    reordered.swapAt(from, from + (up ? -1 : 1))
    await editEval(["action": "reorder", "evalIds": reordered])
  }
}
