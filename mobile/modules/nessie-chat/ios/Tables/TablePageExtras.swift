import NessieUI
import SwiftUI
import UIKit

/// Copy link, Rename table, and the page that could not be opened.
extension TablePage {
  /// The conversation card's team address, on the saved view that is open.
  func copyLink() {
    let path = TablesAddress.teamTable(tableID, view: model.viewID)
    Task { @MainActor in
      let link = try? await DocsAPI.internalLink(client.api, path: path)
      guard client.api.isActive, !Task.isCancelled else { return }
      guard let link else {
        toast = NessieToast(tablesText("refusals.generic"))
        return
      }
      UIPasteboard.general.string = link
      toast = NessieToast(tablesText("page.linkCopied"))
    }
  }

  func renameSheet(_ view: some View) -> some View {
    let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    return view.nessieSheet(
      tablesText("page.rename"), isPresented: $renaming, size: .medium,
      confirm: NessieSheetAction(tablesText("column.save"), disabled: trimmed.isEmpty) {
        Task { await rename(String(trimmed.prefix(200))) }
      }
    ) {
      NessieTextField(tablesText("page.rename"), text: $newName).nessiePageMargin()
    }
  }

  @MainActor private func rename(_ name: String) async {
    do {
      _ = try await client.update(tableID, name: name, description: nil, audience: nil)
      renaming = false
      await reload()
    } catch {
      renaming = false
      toast = NessieToast(tablesRefusalMessage(tablesRefusalRead(of: error)))
    }
  }

  @ViewBuilder func openFailed(_ sentence: String, retry: @escaping () -> Void) -> some View {
    NessieErrorState(sentence, title: tablesText("page.openFailed.title"), retry: retry)
    NessieLink(tablesText("page.openFailed.back")) { navigate(TablesAddress.list(projectID: projectID)) }
      .nessiePageMargin()
  }
}
