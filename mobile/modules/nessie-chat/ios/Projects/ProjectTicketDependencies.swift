import NessieUI
import SwiftUI

/// *Depends on* and *Waiting for this ticket* in the ticket sheet
/// (docs/standards/ticket-numbers-and-dependencies.md). Adding and removing save at once, apart from
/// the ticket's own fields, and a refusal shows where it happened.
struct ProjectTicketDependencies: View {
  let api: ChatAPI
  let taskID: String
  let projectID: String
  /// What the search lists before anything is typed.
  let boardID: String?
  let canWrite: Bool
  /// A ticket of the list was tapped: its id, and its project's when it has one.
  let onOpen: (String, String) -> Void

  @State private var dependencies: [ChatValue] = []
  @State private var blocking: [ChatValue] = []
  @State private var loaded = false
  @State private var loadFailed = false
  @State private var removing = false
  @State private var refusal: String?
  @State private var picking = false
  @State private var revision = 0

  private var path: String { "/api/v1/tasks/" + ClientsLink.segment(taskID) + "/dependencies" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      // A reader of a ticket with neither has nothing to learn here.
      if canWrite || loadFailed || !dependencies.isEmpty {
        if let refusal {
          NessieNotice(refusal, tone: .danger).nessiePageMargin()
        }
        NessieSection(projectsText("taskDependencies.title")) {
          if loadFailed {
            NessieErrorState(projectsText("taskDependencies.loadError"), layout: .inline) { revision += 1 }
          } else if !loaded {
            NessieSpinner()
          } else {
            if dependencies.isEmpty {
              NessieListRow(projectsText("taskDependencies.empty"))
            }
            ForEach(dependencies, id: \.id) { ticket in
              HStack(spacing: NessieSpace.s0) {
                ticketRow(ticket)
                if canWrite {
                  NessieIconButton(
                    .close, label: projectsText("taskDependencies.removeNamed", ["title": spokenName(ticket)]),
                    size: .compact
                  ) { Task { await remove(ticket.id) } }
                  .disabled(removing)
                  .padding(.trailing, NessieSpace.s8)
                }
              }
            }
            if canWrite {
              NessieListRow(projectsText("taskDependencies.add"), leading: .icon(.plus, tone: .accent)) {
                refusal = nil
                picking = true
              }
              .accessibilityIdentifier("nessie.native.ticket.dependency.add")
            }
          }
        }
      }
      if !blocking.isEmpty {
        NessieSection(projectsText("taskDependencies.blocking")) {
          ForEach(blocking, id: \.id) { ticketRow($0) }
        }
      }
    }
    .task(id: revision) { await load() }
    .nessieSheet(projectsText("taskDependencies.add"), isPresented: $picking, size: .large) {
      ProjectTicketPicker(
        api: api,
        boardID: boardID,
        exclude: Set([taskID] + dependencies.map(\.id)),
        waiting: Set(blocking.map(\.id)),
        onPick: add
      )
    }
  }

  private func spokenName(_ ticket: ChatValue) -> String {
    ticket["key"].text.isEmpty ? projectsTicketTitle(ticket) : ticket["key"].text
  }

  private func ticketRow(_ ticket: ChatValue) -> some View {
    let elsewhere = ticket["projectId"].text != projectID
    return NessieListRow(
      projectsTicketTitle(ticket),
      subtitle: projectsDetails(
        ticket["key"].text,
        elsewhere ? ticket["projectName"].text : "",
        dependencyColumnLabel(ticket),
        projectsTypeName(ticket["type"])
      ),
      leading: projectsTicketMark(ticket["type"])
    ) { onOpen(ticket.id, ticket["projectId"].text) }
  }

  private func show(_ value: ChatValue) {
    dependencies = value["dependencies"].items
    blocking = value["blocking"].items
    loaded = true
    loadFailed = false
  }

  private func load() async {
    do {
      let value = try await api.get(path, forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      show(value)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      loadFailed = !loaded
    }
  }

  /// Nil when it was added; otherwise what the picker says and stays open with.
  private func add(_ ticketID: String) async -> String? {
    do {
      let value = try await api.get(path, "POST", ["dependsOnTaskIds": [ticketID]])
      guard api.isActive else { return nil }
      show(value)
      picking = false
      return nil
    } catch {
      return projectsDependencyFailure(error)
    }
  }

  private func remove(_ ticketID: String) async {
    guard !removing else { return }
    removing = true
    refusal = nil
    defer { removing = false }
    do {
      let value = try await api.get(path + "/" + ClientsLink.segment(ticketID), "DELETE")
      guard api.isActive else { return }
      show(value)
    } catch {
      refusal = projectsDependencyFailure(error)
    }
  }
}

private func dependencyColumnLabel(_ ticket: ChatValue) -> String {
  let column = projectsColumnName(.object([
    "name": ticket["columnName"], "systemNameKey": ticket["columnSystemNameKey"],
  ]))
  return column.isEmpty ? projectsStatusLabel(ticket["status"].text) : column
}

/// The search inside *Add dependency*: a title, a number or a key finds any ticket of the team.
private struct ProjectTicketPicker: View {
  let api: ChatAPI
  let boardID: String?
  let exclude: Set<String>
  /// These already wait for the ticket, so adding one would make a circle: said before it is tried.
  let waiting: Set<String>
  let onPick: (String) async -> String?

  @State private var text = ""
  @State private var saving = false
  @State private var refusal: String?

  private var restingFilter: String {
    guard text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
          let boardID, !boardID.isEmpty else { return "" }
    return "boardId=" + ClientsLink.segment(boardID)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSearchField(text: $text, placeholder: projectsText("ticketPicker.search"))
        .accessibilityIdentifier("nessie.native.ticket.dependency.search")
        .nessiePageMargin()
      if let refusal {
        NessieNotice(refusal, tone: .danger).nessiePageMargin()
      }
      TicketSearchRows(
        api: api, filter: restingFilter, text: text, exclude: exclude, forceNetwork: true, includeColumn: true
      ) {
        option($0)
      }
    }
  }

  private func option(_ ticket: ChatValue) -> some View {
    let alreadyWaits = waiting.contains(ticket.id)
    return NessieListRow(
      projectsTicketTitle(ticket),
      subtitle: projectsDetails(
        ticket["key"].text,
        alreadyWaits ? projectsText("taskDependencies.alreadyWaits") : dependencyColumnLabel(ticket),
        projectsTypeName(ticket["type"])
      ),
      leading: projectsTicketMark(ticket["type"]),
      action: alreadyWaits ? nil : { Task { await pick(ticket.id) } }
    )
    .disabled(saving)
  }

  private func pick(_ ticketID: String) async {
    guard !saving else { return }
    saving = true
    refusal = nil
    defer { saving = false }
    refusal = await onPick(ticketID)
  }
}
