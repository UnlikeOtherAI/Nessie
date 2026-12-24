import NessieUI
import SwiftUI

/// `/projects/:projectId/docs*` — Native project documents browser & reader (also reusable for Knowledge spaces).
struct ProjectDocsPage: View {
  let api: ChatAPI
  let projectID: String?
  let initialSpaceID: String?
  let initialPageID: String?
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<DocsState> = .loading
  @State private var activePage: ChatValue?
  @State private var activePageLoading = false
  @State private var currentFolderID: String?
  @State private var query = ""
  @State private var showCreate = false
  @State private var newTitle = ""
  @State private var newBody = ""
  @State private var saving = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  struct DocsState {
    let space: ChatValue
    let pages: [ChatValue]
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      if let projectID {
        ProjectSectionTabs(projectID: projectID, active: .docs, navigate: navigate)
      }
      NessieSearchField(text: $query, placeholder: projectsText("search.title"))
        .nessiePageMargin()
      if let projectID {
        NessieSection {
          NessieListRow(
            projectsText("tables.title"),
            leading: .icon(.database, tone: .info),
            accessory: .chevron
          ) { navigate(ProjectsRoute.project(projectID, tab: "docs") + "/tables") }
        }
      }
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { state in
        if currentFolderID != nil {
          NessieSection {
            NessieListRow(projectsText("common.back"), leading: .icon(.arrowLeft)) {
              currentFolderID = nil
            }
          }
        }
        let visible = visiblePages(state.pages)
        if visible.isEmpty {
          NessieEmptyState(projectsText("knowledge.emptyList"), icon: .document)
        } else {
          NessieSection(state.space["name"].text) {
            ForEach(visible, id: \.id) { page in
              let isFolder = page["kind"].text == "folder"
              NessieListRow(
                page["title"].text,
                subtitle: projectsDetails(page["kind"].text, DevTime.relative(page["updatedAt"].text)),
                leading: .icon(isFolder ? .folder : .fileText, tone: isFolder ? .accent : .neutral),
                accessory: .chevron
              ) {
                if isFolder {
                  currentFolderID = page.id
                } else {
                  Task { await openPage(page.id) }
                }
              }
            }
          }
        }
      })
    }
    .overlay(alignment: .bottomTrailing) {
      if case .loaded = phase {
        NessieFAB(.plus, label: projectsText("knowledge.newDocument")) {
          newTitle = ""
          newBody = ""
          showCreate = true
        }
        .padding(NessieSpace.s16)
      }
    }
    .navigationTitle(projectsText("navigation.tileLabels.docs"))
    .sheet(item: Binding(
      get: { activePage.map { DocSheetItem(id: $0.id, page: $0) } },
      set: { if $0 == nil { activePage = nil } }
    )) { item in
      DocumentReaderSheet(api: api, page: item.page) {
        activePage = nil
        revision += 1
      }
    }
    .nessieSheet(
      projectsText("knowledge.newDocument"),
      isPresented: $showCreate,
      size: .large,
      confirm: NessieSheetAction(
        projectsText("shell.create.title"),
        disabled: newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await createPage() } }
    ) {
      NessieFormField(projectsText("taskDialog.title"), isRequired: true) {
        NessieTextField(projectsText("taskDialog.titlePlaceholder"), text: $newTitle)
      }
      .nessiePageMargin()
      NessieFormField(projectsText("taskDescription.title")) {
        NessieTextArea(projectsText("taskDescription.placeholder"), text: $newBody)
      }
      .nessiePageMargin()
    }
    .nessieToast($toast)
    .task(id: revision) {
      await reload()
      if let pageID = initialPageID, !pageID.isEmpty, activePage == nil {
        await openPage(pageID)
      }
    }
  }

  private func visiblePages(_ all: [ChatValue]) -> [ChatValue] {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    if !term.isEmpty {
      return all.filter { $0["title"].text.localizedCaseInsensitiveContains(term) }
    }
    if let folder = currentFolderID {
      return all.filter { $0["parentPageId"].text == folder }
    }
    return all.filter { $0["parentPageId"].text.isEmpty }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let space: ChatValue
      if let sid = initialSpaceID, !sid.isEmpty {
        space = try await api.get("/api/v1/knowledge/spaces/" + ClientsLink.segment(sid))
      } else if let pid = projectID {
        let spaces = (try? await api.get("/api/v1/knowledge/spaces").items) ?? []
        if let existing = spaces.first(where: { $0["projectId"].text == pid }) {
          space = existing
        } else {
          space = try await api.get("/api/v1/knowledge/projects/" + ClientsLink.segment(pid) + "/documents", "POST", [:])
        }
      } else {
        let spaces = try await api.get("/api/v1/knowledge/spaces").items
        guard let first = spaces.first else {
          phase = .loaded(DocsState(space: .null, pages: []))
          return
        }
        space = first
      }
      let summariesPath = "/api/v1/knowledge/spaces/" + ClientsLink.segment(space.id) + "/page-summaries"
      let pages = try await api.get(summariesPath).items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(DocsState(space: space, pages: pages))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("directory.error"))
    }
  }

  private func openPage(_ pageID: String) async {
    activePageLoading = true
    defer { activePageLoading = false }
    if let detail = try? await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(pageID)) {
      activePage = detail
    }
  }

  private func createPage() async {
    guard case .loaded(let state) = phase, !state.space.id.isEmpty, !saving else { return }
    let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty else { return }
    saving = true
    defer { saving = false }
    do {
      var body: [String: Any] = ["title": title, "kind": "document", "body": newBody]
      if let folder = currentFolderID { body["parentPageId"] = folder }
      _ = try await api.get("/api/v1/knowledge/spaces/" + ClientsLink.segment(state.space.id) + "/pages", "POST", body)
      showCreate = false
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}

struct DocSheetItem: Identifiable {
  let id: String
  let page: ChatValue
}

/// Native document reader & quick-edit sheet.
struct DocumentReaderSheet: View {
  let api: ChatAPI
  let page: ChatValue
  let onClose: () -> Void

  @State private var editing = false
  @State private var title: String
  @State private var bodyText: String
  @State private var saving = false
  @State private var error: String?

  init(api: ChatAPI, page: ChatValue, onClose: @escaping () -> Void) {
    self.api = api
    self.page = page
    self.onClose = onClose
    _title = State(initialValue: page["title"].text)
    let latest = page["latestVersion"]["body"].text
    let published = page["publishedVersion"]["body"].text
    _bodyText = State(initialValue: latest.isEmpty ? published : latest)
  }

  var body: some View {
    NessieSheetScaffold(
      title.isEmpty ? projectsText("navigation.tileLabels.docs") : title,
      subtitle: DevTime.relative(page["updatedAt"].text),
      confirm: editing ? NessieSheetAction(
        projectsText("common.save"),
        disabled: title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await save() } } : nil,
      onClose: onClose
    ) {
      if let error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      if editing {
        NessieFormField(projectsText("taskDialog.title"), isRequired: true) {
          NessieTextField(projectsText("taskDialog.titlePlaceholder"), text: $title)
        }
        .nessiePageMargin()
        NessieFormField(projectsText("taskDescription.title")) {
          NessieTextArea(projectsText("taskDescription.placeholder"), text: $bodyText)
        }
        .nessiePageMargin()
      } else {
        if !page["summary"].text.isEmpty {
          NessieNotice(page["summary"].text, tone: .info).nessiePageMargin()
        }
        if bodyText.isEmpty {
          NessieEmptyState(projectsText("knowledge.empty"), icon: .fileText)
        } else {
          NessieCard {
            Text(bodyText).nessieText(.body, .ink).textSelection(.enabled)
          }
          .nessiePageMargin()
        }
        if !page["publishedReadOnly"].yes {
          NessieButton(projectsText("knowledge.edit"), variant: .secondary, fullWidth: true) { editing = true }
            .nessiePageMargin()
        }
      }
    }
  }

  private func save() async {
    saving = true
    error = nil
    defer { saving = false }
    do {
      var headers: [String: String] = [:]
      if case .number(let rawRev) = page["revision"] {
        headers["If-Match"] = "\"\(Int(rawRev))\""
      }
      _ = try await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(page.id), "PATCH", [
        "title": title.trimmingCharacters(in: .whitespacesAndNewlines),
        "body": bodyText
      ], headers: headers)
      onClose()
    } catch {
      let failure = error as? ChatFailure
      if failure?.status == 409 {
        _ = try? await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(page.id), forceNetwork: true)
      }
      self.error = failure?.message ?? projectsText("common.forms.actionFailed")
    }
  }
}
