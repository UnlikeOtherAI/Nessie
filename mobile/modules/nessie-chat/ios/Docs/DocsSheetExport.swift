import NessieUI
import SwiftUI

/// The two things a phone does with a whole spreadsheet, as the web's export and save-version dialogs do them.
struct DocsSheetTools: ViewModifier {
  let api: ChatAPI
  let page: DocsPage
  let tabs: [DocsSheetTab]
  /// The sheet on screen: its filter is what the xlsx warning is about.
  let active: Int
  @Binding var exporting: Bool
  @Binding var naming: Bool
  let changed: () -> Void

  @State private var format = "xlsx"
  @State private var sheet = 0
  @State private var filtered = false
  @State private var comment = ""
  @State private var shared: DocsSharedFile?
  @State private var toast: NessieToast?

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        docsText("sheet.export"), isPresented: $exporting, size: .medium,
        confirm: NessieSheetAction(docsText("action.download")) { Task { await export() } }
      ) { form.nessiePageMargin() }
      .nessieSheet(
        docsText("sheet.saveVersion"), isPresented: $naming, size: .medium,
        confirm: NessieSheetAction(docsText("sheet.saveVersion")) { Task { await save() } }
      ) {
        NessieFormField(docsText("field.changeComment"), help: docsText("sheet.versionHelp")) {
          NessieTextField(docsText("sheet.versionExample"), text: $comment)
        }
        .nessiePageMargin()
      }
      .task(id: exporting) { await readFilter() }
      .onChange(of: naming) { _, open in if open { comment = "" } }
      .sheet(item: $shared) { file in DocsShareSheet(url: file.url) }
      .nessieToast($toast)
  }

  private var form: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(docsText("sheet.exportFormat")) {
        NessieSelect(docsText("sheet.exportFormat"), selection: $format, options: [
          NessieOption("xlsx", docsText("sheet.exportExcel")), NessieOption("csv", docsText("sheet.exportCsv"))
        ])
      }
      if format == "csv" {
        NessieFormField(docsText("sheet.exportSheet")) {
          NessieSelect(
            docsText("sheet.exportSheet"), selection: $sheet,
            options: tabs.filter { !$0.hidden }.map { NessieOption($0.index, $0.name) })
        }
      }
      if format == "xlsx", filtered { NessieNotice(docsText("sheet.exportFiltered"), tone: .warning) }
    }
  }

  private var base: String { "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/spreadsheet/" }

  @MainActor private func readFilter() async {
    guard exporting else { return }
    filtered = false
    // Not knowing only costs the warning; the download itself does not depend on it.
    let value = try? await api.get(base + "filters/" + String(active))
    filtered = value.map { $0["filter"] != .null } ?? false
  }

  @MainActor private func export() async {
    exporting = false
    toast = NessieToast(docsText("download.preparing"))
    do {
      let target = try DocsFiles.temporaryFolder()
        .appendingPathComponent(DocsDownload.cleanName(page.title) + "." + format)
      var query = ["format": format]
      if format == "csv" { query["sheet"] = String(sheet) }
      try await api.download(docsQuery(base + "export", query), to: target)
      guard api.isActive else { return }
      toast = nil
      shared = DocsSharedFile(url: target)
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("download.failed"))
    }
  }

  @MainActor private func save() async {
    naming = false
    let words = comment.trimmingCharacters(in: .whitespacesAndNewlines)
    do {
      _ = try await api.get(base + "versions", "POST", ["changeComment": words.isEmpty ? "named version" : words])
      changed()
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("error.actionFailed"))
    }
  }
}
