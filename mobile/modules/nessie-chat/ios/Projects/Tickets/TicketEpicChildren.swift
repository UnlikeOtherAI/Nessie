import NessieUI
import SwiftUI

/// The tickets an epic holds (docs/standards/ticket-types-and-epics.md): one level deep, on its own
/// board. A ticket is added here or taken out, and each opens in the sheet's place.
struct TicketEpicChildren: View {
  @ObservedObject var store: TicketStore
  let epic: ChatValue
  /// Opens the sheet for a new ticket of this epic.
  let create: () -> Void

  @State private var pages = TicketEpicPages()
  @State private var failed = false
  @State private var paging: NessiePagingState = .finished
  @State private var adding = false
  @State private var retries = 0

  private var api: ChatAPI { store.api }
  private var editable: Bool { store.editable && !store.writing }

  var body: some View {
    let tickets = pages.tickets
    NessieSection(ticketsText("taskDialog.epicChildren"), footer: footer) {
      if failed {
        NessieErrorState(ticketsText("taskDialog.epicChildrenLoadError"), layout: .inline) { retries += 1 }
      } else if tickets == nil {
        NessieSpinner()
      } else if tickets?.isEmpty == true {
        NessieListRow(ticketsText("taskDialog.epicChildrenEmpty"))
      }
      ForEach(tickets ?? [], id: \.id) { ticket in
        NessieListRow(
          projectsTicketTitle(ticket),
          subtitle: projectsDetails(ticket["key"].text, projectsStatusLabel(ticket["status"].text),
                                   projectsTypeName(ticket["type"])),
          leading: projectsTicketMark(ticket["type"]), accessory: .chevron
        ) { store.openTicket?(ticket.id, store.projectID) }
        .contextMenu {
          if editable {
            Button(ticketsText("taskDialog.epicChildrenRemoveNamed", ["title": projectsTicketTitle(ticket)])) {
              Task { await store.group(ticket.id, under: nil) }
            }
          }
        }
        .nessieSwipeActions(trailing: editable ? [
          NessieSwipeAction(ticketsText("taskDialog.epicChildrenRemove"), icon: .linkRemove, tone: .danger) {
            Task { await store.group(ticket.id, under: nil) }
          }
        ] : [])
      }
      if let next = pages.next {
        NessieLoadMore(paging, title: ticketsText("taskDialog.epicChildrenMore")) {
          Task { await load(after: next) }
        }
      }
      if editable && !TicketBoardModel.isArchived(epic) {
        NessieListRow(ticketsText("taskDialog.epicChildrenAdd"), leading: .icon(.plus, tone: .accent)) { create() }
        NessieListRow(ticketsText("taskDialog.epicChildrenAddExisting"), leading: .icon(.folderPlus, tone: .accent)) {
          adding = true
        }
      }
    }
    .task(id: [store.revision, retries]) { await load(after: nil) }
    .onChange(of: TicketBoardModel.isArchived(epic)) { _, closed in
      if closed { adding = false }
    }
    .nessieSheet(ticketsText("taskDialog.epicChildrenAddExisting"), isPresented: $adding, size: .large) {
      TicketSearchSheet(
        api: store.api,
        filter: "isEpic=false&parentTaskId=none&boardId=" + ClientsLink.segment(store.boardID),
        exclude: Set([epic.id])
      ) { ticket in
        adding = false
        Task { await store.group(ticket.id, under: epic.id) }
      }
    }
  }

  private var footer: String? {
    let progress = epic["progress"]
    guard progress != .null else { return nil }
    return ticketsText("taskDialog.epicChildrenProgress", [
      "done": String(progress["done"].count), "count": String(progress["total"].count)])
  }

  /// The epic's tickets in their saved order, 25 at a time, archived ones included.
  private func load(after cursor: String?) async {
    let revision = store.revision
    if let cursor {
      guard paging != .loading, cursor == pages.next else { return }
    }
    failed = false
    paging = .loading
    do {
      var path = "/api/v1/tasks/search?parentTaskId=" + ClientsLink.segment(epic.id)
        + "&includeArchived=true&limit=25"
      if let cursor { path += "&cursor=" + ClientsLink.segment(cursor) }
      let page = try await api.page(path, forceNetwork: true)
      guard api.isActive, !Task.isCancelled, revision == store.revision else { return }
      pages.accept(page, after: cursor)
      paging = pages.next == nil ? .finished : .more
    } catch {
      guard api.isActive, !Task.isCancelled, revision == store.revision else { return }
      if cursor == nil || projectsAccessLost(error) {
        pages = TicketEpicPages()
        failed = true
      } else {
        paging = .failed(ticketsText("taskDialog.epicChildrenLoadError"))
      }
    }
  }
}
