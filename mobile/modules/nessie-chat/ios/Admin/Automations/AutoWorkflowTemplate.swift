import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// One workflow: what it does, where it is installed, and the ways out of it (`Workflows.tsx`, Template).
struct AutoWorkflowTemplate: View {
  let session: AdminSession
  let id: String
  let head: [AutoItem]
  let installation: (String) -> Void
  let deleted: () -> Void
  @StateObject private var query = AutoQuery()
  @StateObject private var list = AutoPages()
  @StateObject private var work = AutoWork()
  @StateObject private var removal = AutoWork()
  @State private var confirming = false
  @State private var exported: DocsSharedFile?

  private var path: String { "/api/v1/workflows/" + Auto.segment(id) }
  private var installations: String {
    list.path("/api/v1/workflows/workflow-installations", [("workflowTemplateId", id)])
  }
  private var template: ChatValue? { query.data?.id == id ? query.data : nil }
  private var rows: [ChatValue] {
    list.rows.filter { $0["workflowTemplateId"].text == id }.sorted { $0["updatedAt"].text > $1["updatedAt"].text }
  }
  private var installed: Bool {
    (template?["installationSummary"]["total"].count ?? 0) > 0 || (list.total ?? 0) > 0 || !rows.isEmpty
  }
  private var removable: Bool {
    !installed && !work.busy && list.query.data != nil && list.query.failure == nil && !list.query.fetching
  }

  var body: some View {
    AutoScreen(
      session: session, title: adminText("triggers.automations.title"), items: items, sheet: sheet,
      refresh: {
        await query.load(session, path)
        await list.load(session, installations)
      }
    )
    .task { await query.load(session, path) }
    .task(id: installations) { await list.load(session, installations) }
    .sheet(item: $exported) { DocsShareSheet(url: $0.url) }
  }

  private var items: [AutoItem] {
    if let pending = query.state(session, adminText("workflows.loadWorkflowsError")) { return head + pending }
    guard let template else {
      return head + [.empty("missing", adminText("workflows.loadWorkflowsError"))]
    }
    return head + facts(template) + actions(template) + steps(template) + places
  }

  private func facts(_ template: ChatValue) -> [AutoItem] {
    let summary = Auto.adminCount("workflows.templateSummary", template["graph"]["steps"].items.count, [
      "version": String(template["version"].count), "date": AutoWorkflowWords.when(template["updatedAt"].text)
    ])
    var items: [AutoItem] = [.row(
      "template", template["name"].text, detail: summary,
      meta: installed ? adminText("workflows.installed") : adminText("workflows.draft"))]
    if let text = Auto.filled(template["description"].text) { items.append(.notice("description", text)) }
    return items
  }

  private func actions(_ template: ChatValue) -> [AutoItem] {
    let installing = work.running == "install"
    var items: [AutoItem] = [
      .button(
        "install", installing ? adminText("workflows.installing") : adminText("workflows.install"),
        primary: true, disabled: work.busy
      ) {
        work.run("install", session) {
          let row = try await session.post(path + "/install")
          installation(row.id)
        }
      },
      .button("design", adminText("workflows.openDesigner")) {
        session.open("/admin/automations/workflows/designer/" + Auto.segment(id))
      },
      .button("export", adminText("workflows.export"), disabled: work.busy) { export(template) },
      .button("delete", adminText("workflows.delete"), danger: true, disabled: !removable) { confirming = true }
    ]
    if installed { items.append(.notice("installed", adminText("workflows.deleteInstalledDisabled"))) }
    if let error = work.error { items.append(.notice("failed", error, .danger)) }
    return items
  }

  private func steps(_ template: ChatValue) -> [AutoItem] {
    let steps = template["graph"]["steps"].items
    var items: [AutoItem] = [.heading("steps", adminText("workflows.stepsSection"))]
    if steps.isEmpty { items.append(.empty("no-steps", adminText("workflows.noStepsDefined"))) }
    for (index, step) in steps.enumerated() {
      let type = AutoWorkflowWords.step(step["type"].text)
      let title = step["title"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      items.append(.row(
        "step-\(index)", "\(index + 1). " + (title.isEmpty ? type : title),
        detail: title.isEmpty || title == type ? nil : type))
    }
    return items
  }

  private var places: [AutoItem] {
    let heading: [AutoItem] = [.heading("installations", adminText("workflows.installations"))]
    if let pending = list.state(session, adminText("workflows.loadWorkflowsError"), prefix: "installations-") {
      return heading + pending
    }
    if rows.isEmpty { return heading + [.empty("empty", adminText("workflows.notInstalled"))] + list.pager() }
    return heading + rows.map { row in
      .row(
        row.id, adminText("workflows.installationTitle", ["id": AutoWorkflowWords.short(row.id)]),
        detail: adminText("workflows.installationUpdated", [
          "version": String(row["workflowTemplateVersion"].count),
          "date": AutoWorkflowWords.when(row["updatedAt"].text)
        ]),
        meta: AutoWorkflowWords.installation(row["status"].text)) { installation(row.id) }
    } + list.pager()
  }

  private var sheet: AutoSheet? {
    guard confirming, removable || removal.busy, let template else { return nil }
    let close = {
      guard !removal.busy else { return }
      removal.error = nil
      confirming = false
    }
    var items: [AutoItem] = [.notice("warning", adminText("workflows.deleteWorkflowBody"), .warning)]
    if let error = removal.error { items.append(.notice("error", error, .danger)) }
    items.append(.button(
      "confirm", removal.busy ? adminText("workflows.deleting") : adminText("workflows.delete"),
      danger: true, disabled: removal.busy
    ) {
      removal.run("delete", session, fallback: adminText("workflows.deleteWorkflowError")) {
        try await session.delete(path)
        confirming = false
        deleted()
      }
    })
    items.append(.button("cancel", adminText("workflows.cancel"), disabled: removal.busy, run: close))
    return AutoSheet(
      adminText("workflows.deleteWorkflowQuestion", ["name": template["name"].text]), locked: removal.busy,
      items: items, close: close)
  }

  private func export(_ template: ChatValue) {
    work.run("export", session) {
      let url = try AutoWorkflowFile.write(template)
      exported = DocsSharedFile(url: url)
    }
  }
}

/// A workflow as a file: what leaves the app, and what is accepted back (`workflow-transfer.ts`).
enum AutoWorkflowFile {
  struct Refused: Error { let message: String }

  static func write(_ template: ChatValue) throws -> URL {
    var file: [String: ChatValue] = [
      "name": template["name"], "graph": template["graph"], "triggers": template["triggers"],
      "version": template["version"]
    ]
    if template["description"] != .null { file["description"] = template["description"] }
    let folder = FileManager.default.temporaryDirectory
      .appendingPathComponent("workflow-" + UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appendingPathComponent(slug(template["name"].text) + ".workflow.json")
    try Data(Auto.pretty(.object(file)).utf8).write(to: url, options: .completeFileProtection)
    return url
  }

  static func slug(_ name: String) -> String {
    let allowed = Set("abcdefghijklmnopqrstuvwxyz0123456789")
    let parts = name.lowercased().split { !allowed.contains($0) }
    return parts.isEmpty ? "workflow" : parts.joined(separator: "-")
  }

  /// The body that creates the workflow a file holds, or a refusal that names what is wrong with it.
  static func read(_ data: Data) throws -> [String: Any] {
    guard let file = try? JSONDecoder().decode(ChatValue.self, from: data) else {
      throw Refused(message: adminText("workflows.invalidJson"))
    }
    guard case .object = file else { throw Refused(message: adminText("workflows.expectedWorkflowObject")) }
    let name = file["name"].text
    if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      throw Refused(message: adminText("workflows.missingWorkflowName"))
    }
    guard case .object = file["graph"] else { throw Refused(message: adminText("workflows.missingWorkflowGraph")) }
    let steps = file["graph"]["steps"].items
    if steps.isEmpty { throw Refused(message: adminText("workflows.missingWorkflowSteps")) }
    let whole = steps.allSatisfy { step in
      if case .string = step["id"], case .string = step["type"] { return true }
      return false
    }
    if !whole { throw Refused(message: adminText("workflows.invalidWorkflowStep")) }
    var body: [String: Any] = ["name": name, "graph": Auto.raw(file["graph"])]
    if case .string(let text) = file["description"] { body["description"] = text }
    if let triggers = Auto.fields(file)["triggers"] { body["triggers"] = Auto.raw(triggers) }
    return body
  }
}

/// Chooses a workflow file and creates the workflow in it.
struct AutoWorkflowImport: View {
  let session: AdminSession
  @Binding var busy: Bool
  let close: () -> Void
  let imported: (String) -> Void
  @State private var picking = false
  @State private var file: URL?
  @State private var error: String?

  var body: some View {
    NessieFormField(adminText("workflows.workflowFile"), isRequired: true, help: ".workflow.json") {
      NessieButton(file?.lastPathComponent ?? L("Choose file"), variant: .secondary, fullWidth: true) {
        picking = true
      }
      .disabled(busy)
    }
    .nessiePageMargin()
    .fileImporter(isPresented: $picking, allowedContentTypes: [.json]) { result in
      error = nil
      file = try? result.get()
      if file == nil { error = adminText("workflows.couldNotReadFile") }
    }
    AutoItems(items: items)
  }

  private var items: [AutoItem] {
    var items: [AutoItem] = []
    if let error { items.append(.notice("error", error, .danger)) }
    items.append(.button(
      "import-file", busy ? adminText("workflows.importing") : adminText("workflows.import"),
      primary: true, disabled: busy || file == nil, run: send))
    items.append(.button("cancel", adminText("workflows.cancel"), disabled: busy, run: close))
    return items
  }

  private func send() {
    guard let file, !busy else { return }
    busy = true
    error = nil
    Task {
      defer { busy = false }
      do {
        guard let data = try? await AdminFilePicker.read(file, limit: 5_000_000) else {
          throw AutoWorkflowFile.Refused(message: adminText("workflows.couldNotReadFile"))
        }
        let body = try AutoWorkflowFile.read(data)
        imported(try await session.post("/api/v1/workflows", body).id)
      } catch let refused as AutoWorkflowFile.Refused {
        error = refused.message
      } catch {
        self.error = adminText("workflows.importFailed")
      }
    }
  }
}
