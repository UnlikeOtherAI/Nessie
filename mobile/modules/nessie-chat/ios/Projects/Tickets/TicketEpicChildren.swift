import NessieUI
import SwiftUI

/// The tickets an epic holds (docs/standards/ticket-types-and-epics.md): one level deep, on its own
/// board. A ticket is added here or taken out, and each opens in the sheet's place.
struct TicketEpicChildren: View {
  @ObservedObject var store: TicketStore
  let epic: ChatValue
  /// Opens the sheet for a new ticket of this epic.
  let create: () -> Void

  @State private var tickets: [ChatValue]?
  @State private var next: String?
  @State private var failed = false
  @State private var paging: NessiePagingState = .finished
  @State private var adding = false
  @State private var retries = 0

  private var api: ChatAPI { store.api }
  private var editable: Bool { store.editable && !store.writing }

  var body: some View {
    NessieSection(ticketsText("taskDialog.epicChildren"), footer: footer) {
      if tickets == nil, failed {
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
      if next != nil {
        NessieLoadMore(paging) { Task { await load(more: true) } }
      }
      if editable {
        NessieListRow(ticketsText("taskDialog.epicChildrenAdd"), leading: .icon(.plus, tone: .accent)) { create() }
        NessieListRow(ticketsText("taskDialog.epicChildrenAddExisting"), leading: .icon(.folderPlus, tone: .accent)) {
          adding = true
        }
      }
    }
    .task(id: store.revision) { await load(more: false) }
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

  /// The epic's tickets, newest page first: 25 at a time, archived ones included.
  private func load(more: Bool) async {
    if more { paging = .loading } else { failed = false }
    do {
      var path = "/api/v1/tasks/search?parentTaskId=" + ClientsLink.segment(epic.id)
        + "&includeArchived=true&limit=25"
      if more, let next { path += "&cursor=" + ClientsLink.segment(next) }
      let page = try await api.page(path, forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      var seen = Set((tickets ?? []).map(\.id))
      tickets = (more ? tickets ?? [] : []) + page["data"].items.filter { seen.insert($0.id).inserted }
      next = page["meta"]["hasMore"].yes ? page["meta"]["nextCursor"].text : nil
      paging = next == nil ? .finished : .more
    } catch {
      if error is CancellationError || !api.isActive { return }
      if more { paging = .failed(projectsText("ticketPicker.error")) } else { failed = true }
    }
  }
}
