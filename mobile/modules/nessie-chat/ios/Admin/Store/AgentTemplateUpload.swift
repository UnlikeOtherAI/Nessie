import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// Sends a package `.zip` to Nessie and says what came with it. `replacing` names the template whose
/// working copy the person is looking at.
struct AgentTemplateUploadSheet: View {
  let session: AdminSession
  var replacing: String?
  let open: (String) -> Void
  @State private var choosing = false
  @State private var file: URL?
  @State private var uploading = false
  @State private var error: String?
  @State private var missing = false
  @State private var result: ChatValue?

  var body: some View {
    if let result {
      receipt(result)
    } else {
      form
    }
  }

  private var form: some View {
    StoreBlock {
      NessieNotice(
        replacing.map { adminText("agentStore.templates.uploadDialog.replaces", ["name": $0]) }
          ?? adminText("agentStore.templates.uploadDialog.intro"), tone: .neutral
      ) {}
      NessieFormField(
        adminText("agentStore.templates.uploadDialog.file"),
        help: adminText("agentStore.templates.uploadDialog.fileHelp"),
        error: missing ? adminText("agentStore.templates.uploadDialog.fileRequired") : nil
      ) {
        NessieButton(file?.lastPathComponent ?? L("Choose file"), icon: .fileArchive, fullWidth: true) {
          choosing = true
        }
        .disabled(uploading)
      }
      if let error { NessieNotice(error, tone: .danger) {} }
      NessieButton(
        uploading
          ? adminText("agentStore.templates.uploadDialog.uploading")
          : adminText("agentStore.templates.uploadDialog.upload"),
        variant: .primary, fullWidth: true, isLoading: uploading
      ) {
        Task { await upload() }
      }
      .disabled(uploading)
    }
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.zip]) { picked in
      if case .success(let url) = picked {
        file = url
        missing = false
        error = nil
      }
    }
  }

  @ViewBuilder private func receipt(_ result: ChatValue) -> some View {
    let report = result["report"]
    let skills = report["skills"].items
    if !skills.isEmpty {
      NessieSection {
        ForEach(skills, id: \.self) { skill in skillRow(skill) }
      }
    }
    let portraits = report["portraits"].items
    if !portraits.isEmpty {
      let draft = result["template"]["draft"]
      let names = portraits.map { TemplatePackage.name(draft, $0["agentId"].text) }.joined(separator: ", ")
      StoreNote(adminText("agentStore.templates.imported.picturesFor", ["names": names]))
    }
    NessieSection {
      NessieListRow(
        adminText("agentStore.templates.check.see"), leading: .icon(.fileArchive), accessory: .chevron,
        action: { open(result["template"]["key"].text) })
    }
  }

  private func skillRow(_ skill: ChatValue) -> some View {
    let state = skill["state"].text
    let added = state == "added"
    let target = skill["skillId"].text
    return NessieListRow(
      adminText("agentStore.templates.imported.skill." + state, ["name": skill["name"].text]),
      subtitle: added ? adminText("agentStore.templates.check.openSkill") : nil,
      accessory: added ? .chevron : .none, titleLines: 6,
      action: added
        ? { session.open("/admin/advanced/skills" + (target.isEmpty ? "" : "/" + adminSegment(target))) } : nil)
  }

  @MainActor private func upload() async {
    guard !uploading else { return }
    guard let file else {
      missing = true
      return
    }
    uploading = true
    error = nil
    defer { uploading = false }
    do {
      let data = try await AdminFilePicker.read(file, limit: 64 * 1_024 * 1_024)
      try Task.checkCancellation()
      let answer = try await session.api.upload(
        data, name: file.lastPathComponent, mime: "application/zip", path: StoreText.templates + "/import")
      try Task.checkCancellation()
      let report = answer["report"]
      if report["skills"].items.isEmpty && report["portraits"].items.isEmpty {
        open(answer["template"]["key"].text)
      } else {
        result = answer
      }
    } catch {
      guard !Task.isCancelled else { return }
      let problems = (error as? ChatFailure)?.details["problems"].items.map(\.text) ?? []
      self.error = problems.isEmpty
        ? adminText("agentStore.templates.uploadDialog.failed")
        : ([adminText("agentStore.templates.uploadDialog.refusedTitle")] + problems).joined(separator: "\n")
    }
  }
}
