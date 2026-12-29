import NessieUI
import SwiftUI

private enum TemplateConfirm: String, Identifiable {
  case publish, withdraw, discard
  var id: String { rawValue }
}

/// `/admin/advanced/agent-templates/:key`: the working copy, its check, and publishing it.
struct AgentTemplateScreen: View {
  let session: AdminSession
  let templateKey: String
  @State private var tab: String
  @State private var detail: ChatValue?
  @State private var missing = false
  @State private var failure: String?
  @State private var attempt = 0
  @State private var busy = ""
  @State private var actionError: String?
  @State private var published = false
  @State private var savedRevision: Int?
  @State private var confirm: TemplateConfirm?
  @State private var more = false
  @State private var uploading = false
  @State private var shared: DocsSharedFile?

  init(session: AdminSession, templateKey: String) {
    self.session = session
    self.templateKey = templateKey
    _tab = State(initialValue: session.query["tab"] ?? "team")
  }

  private var path: String { StoreText.templates + "/" + adminSegment(templateKey) }

  private var title: String {
    guard let draft = detail?["draft"] else { return adminText("agentStore.templates.title") }
    return TemplatePackage.name(draft, draft["lead"].text)
  }

  private var checking: Bool {
    let state = detail?["check"]["state"].text ?? ""
    return state == "pending" || state == "checking"
  }

  var body: some View {
    AdminScreen(title: title, path: session.route.path) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if missing {
          NessieEmptyState(adminText("agentStore.templates.notFound")) {}
        } else if let detail {
          if let failure { NessieNotice(failure, tone: .danger).nessiePageMargin() }
          content(detail)
        } else if let failure {
          NessieErrorState(failure, retry: { attempt += 1 })
        } else {
          NessieSpinner()
        }
      }
      .task(id: attempt) { await read() }
      .onChange(of: tab) { savedRevision = nil }
      .task(id: checking) {
        while checking && !Task.isCancelled {
          try? await Task.sleep(for: .seconds(2))
          if !Task.isCancelled { await read() }
        }
      }
    }
    .nessieActions(
      adminText("agentStore.templates.more"), isPresented: $more, items: moreItems,
      cancelTitle: adminText("agentStore.templates.cancel")
    )
    .nessieConfirm(
      confirmTitle, isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }),
      message: confirmMessage, confirmTitle: confirmLabel, cancelTitle: adminText("agentStore.templates.cancel"),
      destructive: confirm != .publish
    ) {
      let chosen = confirm
      Task { await run(chosen) }
    }
    .nessieSheet(adminText("agentStore.templates.uploadDialog.title"), isPresented: $uploading, size: .large) {
      AgentTemplateUploadSheet(session: session, replacing: title) { key in
        uploading = false
        if key == templateKey {
          tab = "check"
          attempt += 1
        } else {
          session.open(TemplatePackage.templatePath(key) + "?tab=check")
        }
      }
    }
    .sheet(item: $shared) { file in DocsShareSheet(url: file.url) }
  }

  private var withdrawLabel: String {
    detail?["hasBuiltIn"].yes == true
      ? adminText("agentStore.templates.backToShipped")
      : adminText("agentStore.templates.stopOffering")
  }

  private var confirmTitle: String {
    switch confirm {
    case .publish: return adminText("agentStore.templates.confirm.publishTitle")
    case .discard: return adminText("agentStore.templates.discard")
    default: return withdrawLabel
    }
  }

  private var confirmLabel: String {
    switch confirm {
    case .publish: return adminText("agentStore.templates.publish")
    case .discard: return adminText("agentStore.templates.discard")
    default: return withdrawLabel
    }
  }

  private var confirmMessage: String {
    let builtIn = detail?["hasBuiltIn"].yes == true
    let values = ["name": title]
    switch confirm {
    case .publish: return adminText("agentStore.templates.confirm.publish", values)
    case .discard:
      return builtIn
        ? adminText("agentStore.templates.confirm.discardBuiltIn", values)
        : adminText("agentStore.templates.confirm.discard", values)
    default:
      return builtIn
        ? adminText("agentStore.templates.confirm.backToShipped", values)
        : adminText("agentStore.templates.confirm.stopOffering", values)
    }
  }

  private var moreItems: [NessieMenuItem] {
    var items = [NessieMenuItem(adminText("agentStore.templates.download")) { Task { await download() } }]
    if detail?["live"].text == "published" {
      items.append(NessieMenuItem(withdrawLabel, destructive: true) { confirm = .withdraw })
    } else if (detail?["revision"].count ?? 0) > 0 {
      items.append(NessieMenuItem(adminText("agentStore.templates.discard"), destructive: true) { confirm = .discard })
    }
    return items
  }

  @ViewBuilder private func content(_ detail: ChatValue) -> some View {
    let draft = detail["draft"]
    let state = TemplatePackage.stateKey(
      live: detail["live"].text, unpublished: detail["hasUnpublishedChanges"].yes)
    NessieSection {
      NessieListRow(
        adminText("agentStore.templates.state." + state), subtitle: teamsGet(detail), titleLines: 4,
        subtitleLines: 6)
    }
    if !draft["summary"].text.isEmpty { StoreNote(draft["summary"].text) }
    release(detail)
    tabs
    switch tab {
    case "listing", "after":
      let editingTab = tab
      TemplateOfferForm(
        session: session, detail: detail, tab: tab, saved: savedRevision == detail["revision"].count
      ) { saved in
        self.detail = saved
        savedRevision = tab == editingTab ? saved["revision"].count : nil
      }
      .id(tab + "-" + String(detail["revision"].count))
    case "check": AgentTemplateCheck(session: session, detail: detail, openNotes: { tab = "after" })
    case "changes": AgentTemplateChangesList(detail: detail)
    default: AgentTemplateTeam(session: session, detail: detail)
    }
  }

  private var tabs: some View {
    NessieTabStrip(
      selection: $tab,
      tabs: [
        NessieTab("team", adminText("agentStore.templates.tabs.team")),
        NessieTab("listing", adminText("agentStore.templates.tabs.listing")),
        NessieTab("after", adminText("agentStore.templates.tabs.after")),
        NessieTab("check", adminText("agentStore.templates.tabs.check")),
        NessieTab("changes", adminText("agentStore.templates.tabs.changes"))
      ])
  }

  private func teamsGet(_ detail: ChatValue) -> String {
    switch detail["live"].text {
    case "published":
      return adminText("agentStore.templates.teamsGet.published", [
        "date": StoreText.date(detail["publishedAt"].text),
        "number": String(detail["publishedNumber"].count)
      ])
    case "shipped": return adminText("agentStore.templates.teamsGet.shipped")
    default:
      if detail["draft"]["placement"].text == "sub_agent" {
        return adminText("agentStore.templates.teamsGet.noneSubAgent")
      }
      return detail["draft"]["interface"].text == "family"
        ? adminText("agentStore.templates.teamsGet.noneStoreFamily")
        : adminText("agentStore.templates.teamsGet.noneStoreWork")
    }
  }

  @ViewBuilder private func release(_ detail: ChatValue) -> some View {
    let block = TemplatePackage.publishBlock(detail)
    let revision = detail["revision"].count
    let failed = block != nil && !["not_checked", "checking", "check_could_not_finish"].contains(block ?? "")
      && block != "nothing_to_publish"
    let canRun = revision > 0 && block != "checking"
      && (tab == "check" || block == "not_checked" || block == "check_could_not_finish")
    StoreBlock {
      if block == nil {
        NessieNotice(adminText("agentStore.templates.block.ready"), tone: .success) {}
        NessieButton(
          busy == "publish"
            ? adminText("agentStore.templates.publishing")
            : adminText("agentStore.templates.publish"),
          variant: .primary, fullWidth: true, isLoading: busy == "publish"
        ) {
          confirm = .publish
        }
        .disabled(!busy.isEmpty)
      } else if let block, block != "nothing_to_publish" {
        NessieNotice(adminText("agentStore.templates.block." + block), tone: failed ? .danger : .info) {}
        if failed && tab != "check" {
          NessieButton(adminText("agentStore.templates.check.see"), fullWidth: true) { tab = "check" }
        }
      }
      if canRun {
        NessieButton(
          detail["check"] == .null
            ? adminText("agentStore.templates.check.run")
            : adminText("agentStore.templates.check.again"),
          variant: block == nil ? .secondary : .primary, fullWidth: true, isLoading: busy == "check"
        ) {
          Task { await check(revision) }
        }
        .disabled(!busy.isEmpty)
      }
      if let actionError { NessieNotice(actionError, tone: .danger) {} }
      if published {
        NessieNotice(adminText("agentStore.templates.published", ["name": title]), tone: .success) {}
      }
      NessieButton(adminText("agentStore.templates.uploadVersion"), icon: .upload, fullWidth: true) {
        uploading = true
      }
      .disabled(!busy.isEmpty)
      NessieButton(
        adminText("agentStore.templates.more"), variant: .plain, fullWidth: true, isLoading: busy == "more"
      ) {
        more = true
      }
      .disabled(!busy.isEmpty)
    }
  }

  @MainActor private func read() async {
    do {
      let answer = try await session.get(path)
      try Task.checkCancellation()
      detail = answer
      failure = nil
      missing = false
    } catch {
      guard !Task.isCancelled else { return }
      if (error as? ChatFailure)?.status == 404 {
        missing = true
      } else {
        failure = adminText("agentStore.templates.loadError")
      }
    }
  }

  @MainActor private func act(_ name: String, _ work: () async throws -> Void) async {
    guard busy.isEmpty else { return }
    busy = name
    actionError = nil
    published = false
    defer { busy = "" }
    do {
      try await work()
    } catch {
      actionError = TemplatePackage.problems(error, adminText("agentStore.templates.actionFailed"))
    }
  }

  @MainActor private func check(_ revision: Int) async {
    await act("check") {
      try await session.post(path + "/check", ["revision": revision])
      await read()
    }
  }

  @MainActor private func run(_ chosen: TemplateConfirm?) async {
    guard let chosen else { return }
    let revision = detail?["revision"].count ?? 0
    switch chosen {
    case .publish:
      await act("publish") {
        try await session.post(path + "/publish", ["revision": revision])
        published = true
        await read()
      }
    case .withdraw:
      await act("more") {
        try await session.post(path + "/withdraw")
        await read()
      }
    case .discard:
      await act("more") {
        let result = try await session.delete(path)
        if result["remains"].yes {
          await read()
        } else {
          session.open("/admin/advanced/agent-templates")
        }
      }
    }
  }

  @MainActor private func download() async {
    await act("more") {
      let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let file = folder.appendingPathComponent(templateKey + ".nessie-agent.zip")
      try await session.api.download(path + "/package", to: file)
      shared = DocsSharedFile(url: file)
    }
  }
}
