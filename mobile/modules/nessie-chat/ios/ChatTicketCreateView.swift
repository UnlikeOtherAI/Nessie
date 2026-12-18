import SwiftUI

/// Native `Create ticket` (`/compose/ticket`) sheet replacing `<CreateTicketDialog>` on iPhone and iPad.
@MainActor struct ChatTicketCreateView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let cancel: () -> Void
  let open: (String) -> Void

  @State private var projects: [ChatValue] = []
  @State private var boards: [ChatValue] = []
  @State private var types: [ChatValue] = []
  @State private var labels: [ChatValue] = []
  @State private var assignees: [ChatValue] = []
  @State private var agents: [ChatValue] = []

  @State private var title = ""
  @State private var purpose = ""
  @State private var detail = ""
  @State private var images: [ChatTicketImage] = []
  @State private var loadingImage = false
  @State private var projectID = ""
  @State private var boardID = ""
  @State private var typeID = ""
  @State private var priority = "medium"
  @State private var assigneeKey = ""
  @State private var hasDueDate = false
  @State private var dueDate = Calendar.current.date(byAdding: .day, value: 1, to: Date()) ?? Date()
  @State private var selectedLabels: Set<String> = []

  @State private var loaded = false
  @State private var busy = false
  @State private var problem: String?

  private var destinationStorageKey: String {
    "nessie.ticket.dest." + [api.drafts.scope.organization, api.userID].joined(separator: ":")
  }

  private var canCreate: Bool {
    !busy && !loadingImage
      && !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && UUID(uuidString: projectID) != nil
      && UUID(uuidString: boardID) != nil
  }

  @MainActor private func loadInitial() async {
    do {
      async let projTask = api.get("/api/v1/tasks/projects")
      async let assigneesTask = try? api.get("/api/v1/tasks/assignees")
      async let agentsTask = try? api.get("/api/v1/agents")
      let projResult = try await projTask
      projects = projResult.items
      assignees = await assigneesTask?.items ?? []
      agents = await agentsTask?.items ?? []

      if let saved = UserDefaults.standard.dictionary(forKey: destinationStorageKey) as? [String: String],
        let savedProject = saved["projectId"], projects.contains(where: { $0.id == savedProject }) {
        projectID = savedProject
        if let savedBoard = saved["boardId"] { boardID = savedBoard }
      } else if let first = projects.first {
        projectID = first.id
      }
      loaded = true
      problem = nil
    } catch where !Task.isCancelled {
      problem = error.localizedDescription
      loaded = true
    } catch {}
  }

  @MainActor private func loadProject(_ pid: String) async {
    guard UUID(uuidString: pid) != nil else {
      boards = []
      boardID = ""
      types = []
      labels = []
      return
    }
    do {
      let result = try await api.get("/api/v1/tasks/projects/" + pid + "/boards")
      let available = result.items.filter { $0["managedSourceId"] == .null }
      boards = available
      if !available.contains(where: { $0.id == boardID }) {
        boardID = available.first?.id ?? ""
      }
      typeID = ""
      selectedLabels.removeAll()
    } catch where !Task.isCancelled {
      problem = error.localizedDescription
    } catch {}
  }

  @MainActor private func loadBoard(_ bid: String) async {
    guard UUID(uuidString: projectID) != nil, UUID(uuidString: bid) != nil else {
      types = []
      labels = []
      return
    }
    let prefix = "/api/v1/tasks/projects/" + projectID + "/boards/" + bid
    async let typesTask = try? api.get(prefix + "/types")
    async let labelsTask = try? api.get(prefix + "/labels")
    types = (await typesTask)?["types"].items ?? []
    labels = (await labelsTask)?["labels"].items ?? []
    if !types.contains(where: { $0.id == typeID }) { typeID = "" }
    let validLabels = Set(labels.map(\.id))
    selectedLabels = selectedLabels.intersection(validLabels)
  }

  @MainActor private func create() {
    guard canCreate else { return }
    busy = true
    problem = nil
    let pid = projectID
    let bid = boardID
    Task {
      defer { busy = false }
      do {
        var body: [String: Any] = [
          "title": title.trimmingCharacters(in: .whitespacesAndNewlines),
          "projectId": pid,
          "boardId": bid,
          "priority": priority
        ]
        let trimmedPurpose = purpose.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedPurpose.isEmpty { body["purpose"] = trimmedPurpose }
        if UUID(uuidString: typeID) != nil { body["typeId"] = typeID }
        if !selectedLabels.isEmpty { body["labelIds"] = Array(selectedLabels) }
        if assigneeKey.hasPrefix("user:") {
          body["assigneeUserId"] = String(assigneeKey.dropFirst(5))
        } else if assigneeKey.hasPrefix("agent:") {
          body["assigneeAgentId"] = String(assigneeKey.dropFirst(6))
        }
        if hasDueDate {
          let iso = ISO8601DateFormatter()
          iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
          body["dueDate"] = iso.string(from: dueDate)
        }
        for index in images.indices where images[index].uploadID == nil {
          let image = images[index]
          let uploaded = try await api.upload(image.data, name: image.filename, mime: image.mime)
          guard UUID(uuidString: uploaded.id) != nil else {
            throw ChatFailure(message: L("Could not read the selected file."))
          }
          images[index].uploadID = uploaded.id
        }
        let description = ([detail.trimmingCharacters(in: .whitespacesAndNewlines)] + images.compactMap(\.markdown))
          .filter { !$0.isEmpty }.joined(separator: "\n\n")
        if !description.isEmpty { body["detail"] = description }
        if !images.isEmpty { body["attachmentIds"] = images.compactMap(\.uploadID) }
        let created = try await api.get("/api/v1/tasks", "POST", body)
        images.removeAll()
        UserDefaults.standard.set(["projectId": pid, "boardId": bid], forKey: destinationStorageKey)
        if UUID(uuidString: created.id) != nil {
          open("/projects/" + pid + "/board?task=" + created.id)
        } else {
          open("/projects/" + pid + "/board")
        }
      } catch {
        problem = error.localizedDescription
      }
    }
  }

  private func discardUpload(_ id: String?) {
    guard let id else { return }
    Task { _ = try? await api.get("/api/attachments/" + id, "DELETE") }
  }

  var body: some View {
    NavigationStack {
      Form {
        if !loaded {
          ProgressView().tint(palette.link).frame(maxWidth: .infinity).listRowBackground(palette.surface)
        } else {
          Section {
            TextField(L("Title"), text: $title).listRowBackground(palette.surface)
            TextField(L("Summary"), text: $purpose, axis: .vertical).lineLimit(2...4)
              .listRowBackground(palette.surface)
          }

          Section(L("Destination")) {
            Picker(L("Project"), selection: $projectID) {
              ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
            }.listRowBackground(palette.surface)
            Picker(L("Board"), selection: $boardID) {
              if boards.isEmpty { Text(L("None")).tag("") }
              ForEach(boards, id: \.id) { Text($0.label).tag($0.id) }
            }.listRowBackground(palette.surface)
            if !types.isEmpty {
              Picker(L("Type"), selection: $typeID) {
                Text(L("None")).tag("")
                ForEach(types, id: \.id) { Text($0.label).tag($0.id) }
              }.listRowBackground(palette.surface)
            }
          }

          Section(L("Details")) {
            Picker(L("Priority"), selection: $priority) {
              Text(L("Low")).tag("low")
              Text(L("Medium")).tag("medium")
              Text(L("High")).tag("high")
              Text(L("Urgent")).tag("urgent")
            }.listRowBackground(palette.surface)

            Picker(L("Assignee"), selection: $assigneeKey) {
              Text(L("Unassigned")).tag("")
              ForEach(assignees, id: \.id) { user in
                Text(user["displayName"].text.isEmpty ? user.label : user["displayName"].text)
                  .tag("user:" + user.id)
              }
              ForEach(agents, id: \.id) { agent in
                Text(agent.label).tag("agent:" + agent.id)
              }
            }.listRowBackground(palette.surface)

            Toggle(L("Deadline"), isOn: $hasDueDate).listRowBackground(palette.surface)
            if hasDueDate {
              DatePicker(L("Due date"), selection: $dueDate, displayedComponents: .date)
                .listRowBackground(palette.surface)
            }
          }

          if !labels.isEmpty {
            Section(L("Labels")) {
              ForEach(labels, id: \.id) { label in
                Button {
                  if selectedLabels.contains(label.id) {
                    selectedLabels.remove(label.id)
                  } else {
                    selectedLabels.insert(label.id)
                  }
                } label: {
                  HStack {
                    Text(label.label).foregroundStyle(palette.text)
                    Spacer()
                    if selectedLabels.contains(label.id) {
                      Image(systemName: "checkmark").foregroundStyle(palette.link)
                    }
                  }
                }.listRowBackground(palette.surface)
              }
            }
          }

          Section(L("Description")) {
            ChatTicketDescription(
              detail: $detail, images: $images, loading: $loadingImage,
              report: { problem = $0 }, discard: discardUpload)
          }

          if let problem {
            Text(problem).font(.footnote).foregroundStyle(palette.danger).listRowBackground(palette.surface)
          }
        }
      }
      .disabled(busy)
      .scrollContentBackground(.hidden)
      .background { palette.groupedSurface }
      .foregroundStyle(palette.text)
      .listRowSeparatorTint(palette.divider)
      .navigationTitle(L("New ticket"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbarBackground(palette.surface, for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(L("Cancel"), action: cancel).disabled(busy) }
        ToolbarItem(placement: .confirmationAction) {
          if busy {
            ProgressView().accessibilityLabel(L("Uploading…"))
          } else {
            Button(L("Create"), action: create).disabled(!canCreate)
          }
        }
      }
      .task { await loadInitial() }
      .task(id: projectID) { await loadProject(projectID) }
      .task(id: projectID + "/" + boardID) { await loadBoard(boardID) }
    }
    .environment(\.colorScheme, palette.contentScheme)
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
    .interactiveDismissDisabled(busy)
    .onDisappear {
      for image in images { discardUpload(image.uploadID) }
    }
  }
}
