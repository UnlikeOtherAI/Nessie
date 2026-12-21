import NessieUI
import SwiftUI

private let deepRoot = "/api/v1/integrations/deeptest"

/// Keep access checks, people and existing remediation tickets out of persistent Dev snapshots.
struct DevDeepTest: View {
  let api: ChatAPI
  let agreement: Bool
  let open: (String) -> Void
  @Environment(\.nativeClientsPageVisible) private var visible
  @Environment(\.scenePhase) private var phase
  @State private var data: ChatValue?
  @State private var directory: ChatValue?
  @State private var failed = false
  @State private var selected = ""
  @State private var revision = 0
  @State private var directoryRevision = 0

  var body: some View {
    List {
      if failed {
        NessieNotice(fleetTitle("error"), tone: .danger)
        NessieButton(devText("monitor.retry")) { revision += 1 }
      } else if let data {
        if agreement { document(data["document"], access: data["access"]) } else {
          summary(data["access"])
          if let directory { projects(directory) }
        }
      } else { ProgressView(devText("machines.loading")) }
    }
    .navigationTitle(devText(agreement ? "deepTest.agreement.title" : "nav.deepTest"))
    .refreshable { revision += 1 }
    .task(id: [String(revision), String(visible && phase == .active)]) {
      guard visible, phase == .active else { return }
      while !Task.isCancelled && api.isActive {
        await read()
        try? await Task.sleep(for: .seconds(30))
      }
    }
  }

  private func granted(_ access: ChatValue) -> Bool {
    access["identity"]["state"].text == "verified" && access["agreement"]["state"].text == "signed"
  }

  private func read() async {
    do {
      let next = try await api.get(deepRoot + "/access")
      var projects: ChatValue?
      if !agreement && granted(next["access"]) {
        let result = try await api.get(deepRoot + "/projects")
        if result["locked"] == .flag(false) { projects = result }
      }
      try Task.checkCancellation()
      guard api.isActive else { return }
      data = next
      directory = projects
      directoryRevision += 1
      failed = false
      if projects?["projects"].items.contains(where: { $0.id == selected }) != true { selected = "" }
    } catch {
      guard !Task.isCancelled else { return }
      failed = true
      data = nil
      directory = nil
      selected = ""
    }
  }

  @ViewBuilder private func summary(_ access: ChatValue) -> some View {
    let identity = access["identity"]
    let signature = access["agreement"]
    let signed = signature["state"].text == "signed"
    let state = identity["state"].text
    let status = ["checking", "verified", "refused"].contains(state)
      ? devWord("deepTest.access.people.state", state) : devText("deepTest.access.you.notVerified")
    Section {
      NessieListRow(devText("deepTest.access.agreement.organisation"), subtitle: access["organisation"].text)
      NessieListRow(devText("deepTest.access.you.title"), subtitle: devDetails(identity["name"].text, status))
      let label = devText(signed ? "deepTest.agreement.stateSigned" : "deepTest.agreement.stateUnsigned")
      NessieListRow(devText("deepTest.agreement.title"),
                    subtitle: devDetails(label, signature["by"].text, signature["askedName"].text),
                    accessory: .chevron) { open("/dev/deeptest/agreement") }
      if !granted(access) {
        ForEach(access["waiting"].items, id: \.id) { row in
          NessieListRow(row["name"].text, subtitle: row["addedBy"].text)
        }
        NessieButton(fleetTitle("access")) { open("/dev/deeptest?access=identity") }
      } else if directory == nil { NessieNotice(fleetTitle("error")) }
    }
  }

  @ViewBuilder private func document(_ value: ChatValue, access: ChatValue) -> some View {
    NessieListRow(access["organisation"].text, subtitle: value["version"].text)
    if value["draft"].yes { NessieNotice(devText("deepTest.agreement.draft")) }
    ForEach(value["sections"].items, id: \.id) { section in
      Section {
        ForEach(Array(section["paragraphs"].items.enumerated()), id: \.offset) { _, paragraph in
          Text(verbatim: paragraph.text)
        }
      } header: { Text(section["title"].text) }
    }
  }

  @ViewBuilder private func projects(_ value: ChatValue) -> some View {
    Section {
      if value["projects"].items.isEmpty { NessieNotice(devText("deepTest.projects.empty.title")) }
      ForEach(value["projects"].items, id: \.id) { row in
        let state = row["review"]["state"].text
        let status = devWord("deepTest.reviewState", state.isEmpty ? "none" : state)
        NessieListRow(row["name"].text, subtitle: devDetails(row["repository"]["label"].text, status),
                      accessory: .chevron) { selected = selected == row.id ? "" : row.id }
        if !selected.isEmpty && selected == row.id {
          DevRemediation(api: api, project: row, revision: directoryRevision, open: open).id(row.id)
        }
      }
    } header: { Text(devText("deepTest.projects.label")) }
    if !value["people"].items.isEmpty {
      Section {
        ForEach(value["people"].items, id: \.id) { person in
          NessieListRow(person["name"].text, subtitle: devWord("deepTest.access.people.state", person["state"].text))
        }
      } header: { Text(devText("deepTest.access.people.title")) }
    }
  }
}

private struct DevRemediation: View {
  let api: ChatAPI
  let project: ChatValue
  let revision: Int
  let open: (String) -> Void
  @State private var tickets: [ChatValue]?
  @State private var failed = false
  @State private var retry = 0
  @Environment(\.nativeClientsPageVisible) private var visible
  @Environment(\.scenePhase) private var phase

  private var totals: String {
    let levels = ["critical", "high", "medium", "low"].compactMap { level -> String? in
      let total = project["open"][level].count
      return total > 0 ? devWord("deepTest.severity", level) + " " + String(total) : nil
    }
    return levels.isEmpty ? devText("deepTest.projects.nothingOpen") : levels.joined(separator: " · ")
  }

  var body: some View {
    Group {
      NessieListRow(devText("deepTest.projects.open"), subtitle: totals)
        .task(id: [String(visible && phase == .active), String(revision), String(retry)]) {
          guard visible, phase == .active else { return }
          await readTickets()
        }
      if failed {
        NessieButton(devText("monitor.retry")) { retry += 1 }
      } else if let tickets {
        ForEach(tickets, id: \.self) { ticket in
          let status = devWord("deepTest.ticket", ticket["progress"].text)
          if ticket.id.isEmpty { NessieListRow(ticket["key"].text, meta: status) } else {
            NessieListRow(ticket["key"].text, meta: status, accessory: .chevron) {
              let board = "/projects/" + ClientsLink.segment(project.id) + "/board"
              open(ClientsLink.api(board, ["task": ticket.id]))
            }
          }
        }
      } else { ProgressView() }
    }
  }

  private func readTickets() async {
    do {
      let value = try await api.get(deepRoot + "/projects/" + ClientsLink.segment(project.id))
      try Task.checkCancellation()
      guard api.isActive, value["project"].id == project.id else { throw URLError(.badServerResponse) }
      var seen = Set<String>()
      tickets = value["findings"].items.map { $0["ticket"] }.filter {
        !$0["key"].text.isEmpty && seen.insert($0["key"].text).inserted
      }
      failed = false
    } catch {
      if !Task.isCancelled { tickets = nil; failed = true }
    }
  }
}
