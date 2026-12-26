import NessieUI
import SwiftUI

/// A spreadsheet that was made from a file: where it is, and what the file held that a spreadsheet here cannot.
struct DocsSheetImported: Equatable {
  let pageID: String
  let address: String
  /// The server's names for what was left out.
  let losses: [String]

  /// Nil when the answer names no page.
  init?(_ value: ChatValue, address: (String) -> String) {
    pageID = value["page"].id
    guard !pageID.isEmpty else { return nil }
    self.address = address(pageID)
    losses = value["warnings"].items.map { $0["code"].text }
  }
}

extension DocsAPI {
  /// Builds a spreadsheet from a file. The answer names the page and what the file held that it cannot.
  static func importSpreadsheet(_ api: ChatAPI, spaceID: String, parentID: String?, file: DocsPickedFile) async throws
    -> ChatValue {
    var path = "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID) + "/spreadsheets/import"
    if let parentID { path += "?parentPageId=" + ClientsLink.segment(parentID) }
    return try await api.upload(file.bytes(), name: file.name, mime: file.mime, path: path)
  }
}

/// Says what an import left out, once, and opens the spreadsheet when the server has read the whole file.
/// The same page lives in docs/DocsSheetImport.kt.
struct DocsSheetImportResult: ViewModifier {
  let api: ChatAPI
  @Binding var imported: DocsSheetImported?
  let open: (String) -> Void

  @State private var isReady = false

  func body(content: Content) -> some View {
    content.nessieSheet(
      sheetsText(isReady ? "import.done" : "import.reading"),
      isPresented: Binding(get: { imported != nil }, set: { if !$0 { imported = nil } }), size: .medium
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if let losses = imported?.losses, !losses.isEmpty {
          NessieNotice(sheetsText("import.losses"), tone: .warning)
          ForEach(losses, id: \.self) { loss in
            Text("• " + word(loss)).nessieText(.body, .ink)
          }
        } else {
          NessieNotice(sheetsText("import.noLosses"), tone: .success)
        }
        NessieButton(sheetsText("import.open"), variant: .primary, fullWidth: true, isLoading: !isReady) {
          guard let address = imported?.address else { return }
          imported = nil
          open(address)
        }
        .disabled(!isReady)
      }
      .nessiePageMargin()
      .task(id: imported?.pageID) { await wait() }
    }
  }

  private func word(_ loss: String) -> String {
    let known = [
      "charts", "images", "pivot_tables", "comments", "macros", "external_links", "form_controls", "slicers",
      "embedded_objects", "data_connections", "custom_xml", "tables", "autofilter", "data_validation",
      "hyperlinks", "sheet_protection", "outlines", "sparklines"
    ]
    return sheetsText("loss." + (known.contains(loss) ? loss : "other"))
  }

  /// The page exists at once, and holds nothing until the file has been read.
  @MainActor private func wait() async {
    isReady = false
    guard let pageID = imported?.pageID else { return }
    let path = DocsSheetPath(pageID).layout(sheet: nil)
    while !Task.isCancelled, api.isActive {
      if let layout = try? await api.get(path, forceNetwork: true), DocsSheetLayout(layout).headSeq > 0 {
        isReady = true
        return
      }
      do { try await Task.sleep(for: .seconds(1)) } catch { return }
    }
  }
}
