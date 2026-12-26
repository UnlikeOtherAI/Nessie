import Foundation

/// A test run from the designer: saves, makes sure the workflow is installed, starts a run of what was saved and
/// follows it (`useWorkflowTestRun.ts`). The installation keeps the version it was installed with. A step's result
/// is found by the step's own id.
@MainActor final class AutoDesignerTest: ObservableObject {
  @Published private(set) var runID: String?
  @Published private(set) var status = ""
  @Published private(set) var starting = false
  @Published private(set) var error: String?
  @Published private(set) var samples = ChatValue.null
  @Published private var steps: [String: ChatValue] = [:]
  private var recorded = ""

  var running: Bool { runID != nil && ["", "pending", "running"].contains(status) }

  func step(_ id: String) -> ChatValue? { steps[id] }

  func start(_ model: AutoDesignerModel) {
    guard !starting, !running else { return }
    starting = true
    error = nil
    runID = nil
    status = ""
    steps = [:]
    Task {
      defer { starting = false }
      guard let id = await model.save(.manual) else { return }
      do {
        let session = model.session
        let base = "/api/v1/workflows/workflow-installations"
        let ours = try await session.get(base + "?limit=100").items.filter {
          $0["workflowTemplateId"].text == id && $0["active"].yes
        }
        var found = ours.first { $0["status"].text == "active" } ?? ours.first
        if found == nil { found = try await session.post("/api/v1/workflows/" + Auto.segment(id) + "/install") }
        guard let installation = found?.id, !installation.isEmpty else { return }
        let run = try await session.post(
          base + "/" + Auto.segment(installation) + "/run", ["input": [String: Any](), "useSavedGraph": true])
        status = run["status"].text
        runID = run.id
      } catch {
        self.error = model.session.errorMessage(error, fallback: adminText("workflows.testRunError"))
      }
    }
  }

  /// Reads the run until it ends. The screen stops this when it goes away and starts it again when it is back.
  func follow(_ model: AutoDesignerModel) async {
    guard let runID else { return }
    let session = model.session
    while running, !Task.isCancelled {
      if let answer = try? await session.get("/api/v1/workflows/workflow-runs/" + Auto.segment(runID)) {
        guard runID == self.runID else { return }
        status = answer["run"]["status"].text
        steps = Dictionary(answer["steps"].items.map { ($0["stepKey"].text, $0) }, uniquingKeysWith: { $1 })
        if status == "completed" { await record(model, answer["run"]) }
      }
      if running { try? await Task.sleep(for: .milliseconds(1500)) }
    }
  }

  /// Keeps what the steps answered, so an expression can be written against it later. The run stands without it.
  private func record(_ model: AutoDesignerModel, _ run: ChatValue) async {
    let installation = run["installationId"].text
    guard let id = model.id, !installation.isEmpty, recorded != run.id else { return }
    recorded = run.id
    let outputs = steps.filter { $0.value["status"].text == "completed" }.mapValues { Auto.raw($0["output"]) }
    _ = try? await model.session.post("/api/v1/workflows/" + Auto.segment(id) + "/step-samples", [
      "stepOutputs": outputs, "workflowInstallationId": installation, "workflowRunId": run.id
    ])
    await load(model)
  }

  func load(_ model: AutoDesignerModel) async {
    guard let id = model.id else { return }
    if let kept = try? await model.session.get("/api/v1/workflows/" + Auto.segment(id) + "/step-samples") {
      samples = kept["steps"]
    }
  }
}
