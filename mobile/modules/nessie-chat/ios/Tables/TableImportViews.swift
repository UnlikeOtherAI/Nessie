import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The import sheet's content, step by step.
struct TableImportSteps: View {
  @ObservedObject var model: TableImportModel
  let client: TablesClient
  /// Close the sheet and open the table the rows went into.
  let open: (String) -> Void

  @State private var picking = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let problem = model.problem {
        NessieNotice(problem, tone: .danger).nessiePageMargin()
      }
      if model.gettingReady {
        NessieSpinner(tablesText("transfer.import.progress.gettingReady"))
      }
      switch model.stage {
      case .readFailed(let link, let sentence):
        NessieErrorState(sentence, layout: .inline, retry: { Task { await model.resume(client, link: link) } })
          .nessiePageMargin()
      case .source: source
      case .previewFailed(let sentence):
        if model.problem == nil {
          NessieErrorState(sentence, layout: .inline, retry: { Task { await model.retryPreview(client) } })
            .nessiePageMargin()
        }
        source
      case .documents: documents
      case .reading: NessieSpinner(tablesText("transfer.import.source.reading"))
      case .sheets(let sheets): sheetChoice(sheets)
      case .review(let proposal): TableImportReview(model: model, client: client, proposal: proposal)
      case .progress(let imported):
        TableImportProgress(model: model, client: client, imported: imported, open: open)
      }
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: Self.types) { result in
      switch result {
      case .success(let url): Task { await model.upload(client, url: url) }
      case .failure: model.problem = tablesText("transfer.import.failure.unreadable")
      }
    }
  }

  private static let types = ["csv", "tsv", "xlsx"].compactMap { UTType(filenameExtension: $0) }

  private var source: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      Text(tablesText("transfer.import.source.title")).nessieText(.heading, .ink)
      NessieButton(
        tablesText(model.busy ? "transfer.import.source.uploading" : "transfer.import.source.upload"),
        icon: .upload, variant: .primary, fullWidth: true,
        isLoading: model.busy
      ) { picking = true }
      NessieButton(tablesText("transfer.import.source.documents"), icon: .fileText, fullWidth: true) {
        Task { await model.browse(client) }
      }
      .disabled(model.busy)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var documents: some View {
    let directory = model.directory
    if !directory.spaces.isEmpty {
      NessieFormField(tablesText("transfer.import.source.space")) {
        NessieSelect(
          tablesText("transfer.import.source.space"),
          selection: Binding<String?>(
            get: { directory.spaceID },
            set: { id in
              if let id { Task { await model.browse(client, spaceID: id) } }
            }),
          options: directory.spaces.map { NessieOption($0.id, $0.title) })
      }
      .nessiePageMargin()
    }
    if directory.pending != nil {
      NessieSpinner()
    } else if let failure = directory.failure {
      NessieErrorState(failure, layout: .inline, retry: {
        Task { await model.browse(client, spaceID: directory.spaceID) }
      })
      .nessiePageMargin()
    } else if directory.documents.isEmpty {
      NessieEmptyState(tablesText("importPicker.empty"), icon: .fileText)
    } else {
      NessieSection(tablesText("transfer.import.source.document")) {
        ForEach(directory.documents) { document in
          NessieListRow(document.title, leading: .icon(.fileText, tone: .neutral), accessory: .chevron) {
            Task { await model.pick(client, document: document) }
          }
        }
      }
    }
  }

  private func sheetChoice(_ sheets: [String]) -> some View {
    NessieSection(tablesText("transfer.import.sheet.title")) {
      ForEach(sheets, id: \.self) { sheet in
        NessieListRow(sheet, accessory: .chevron) { Task { await model.pick(client, sheet: sheet) } }
      }
    }
  }
}

/// The import sheet: its steps, and "Import N rows" while the columns are being checked.
struct TableImportSheet: ViewModifier {
  @ObservedObject var model: TableImportModel
  let client: TablesClient
  @Binding var isPresented: Bool
  let open: (String) -> Void

  private var confirm: NessieSheetAction? {
    guard case .review(let proposal) = model.stage else { return nil }
    let title = tablesCount(
      "transfer.import.start", proposal.rowCount, ["formatted": tableCount(proposal.rowCount)])
    return NessieSheetAction(title, disabled: model.busy, isLoading: model.busy) {
      Task { await model.begin(client) }
    }
  }

  func body(content: Content) -> some View {
    content.nessieSheet(
      tablesText("actions.import"), isPresented: $isPresented, size: .large, confirm: confirm
    ) {
      TableImportSteps(model: model, client: client, open: open)
    }
  }
}
