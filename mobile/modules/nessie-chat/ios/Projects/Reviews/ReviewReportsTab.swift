import NessieUI
import OSLog
import QuickLook
import SwiftUI

/// The review's reports: asked for in a format, and opened in the app's viewer once they are ready.
struct ReviewReportsTab: View {
  let reports: [ChatValue]
  /// The tracks a report can be asked for.
  let tracks: [String]
  /// Nil on the example, which has no reports to ask for.
  let store: ReviewStore?
  /// The review the page shows; "" is the latest.
  let reviewID: String

  @State private var asking = false
  @State private var opening = ""
  @State private var previewURL: URL?
  @State private var shared: CompanionFile?
  @State private var temporary: CompanionFile?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if store != nil {
        NessieButton(deepText("reports.generate"), fullWidth: true) { asking = true }.nessiePageMargin()
      }
      if reports.isEmpty {
        NessieEmptyState(deepText("reports.empty.title"), message: deepText("reports.empty.text"), icon: .file)
      } else {
        NessieSection {
          ForEach(reports, id: \.id) { report in
            row(report)
          }
        }
      }
    }
    .nessieSheet(deepText("reports.generate"), isPresented: $asking) {
      if let store {
        ReviewReportRequest(store: store, tracks: tracks, reviewID: reviewID) { asking = false }
      }
    }
    .sheet(item: $shared, onDismiss: cleanup, content: { file in CompanionShareSheet(url: file.url) })
    .modifier(ReviewReportPreview(url: $previewURL, store: store, closed: cleanup))
    .onDisappear(perform: cleanup)
  }

  private func size(_ bytes: ChatValue) -> String {
    if bytes == .null { return "—" }
    let count = bytes.count
    return count < 1024 ? String(count) + " B" : String(Int((Double(count) / 1024).rounded())) + " KB"
  }

  private func row(_ report: ChatValue) -> some View {
    let state = report["status"].text
    let format = report["format"].text
    let track = report["track"].text
    let ready = state == "ready"
    let open: (() -> Void)? = ready ? { Task { await download(report.id, format: format) } } : nil
    return NessieListRow(
      projectsDetails(format.uppercased(), track.isEmpty ? nil : reviewTrackName(track)),
      subtitle: projectsDetails(deepDate(report["createdAt"].text, time: true), size(report["sizeBytes"])),
      leading: .icon(.file),
      accessory: .pill(
        deepText("reports.state." + state), tone: ready ? .success : state == "failed" ? .danger : .info),
      action: open)
  }

  private func cleanup() {
    temporary?.remove()
    temporary = nil
  }

  @MainActor private func download(_ id: String, format: String) async {
    guard let store, opening.isEmpty else { return }
    opening = id
    defer { opening = "" }
    let name = "deeptest-report." + (format == "markdown" ? "md" : format)
    let query = reviewID.isEmpty ? "" : "?reviewId=" + ClientsLink.segment(reviewID)
    do {
      let file = try CompanionFile.destination(name: name)
      defer { if temporary?.id != file.id { file.remove() } }
      try await store.api.download(
        store.path + "/reports/" + ClientsLink.segment(id) + "/download" + query, to: file.url)
      cleanup()
      temporary = file
      if QLPreviewController.canPreview(file.url as NSURL) { previewURL = file.url } else { shared = file }
    } catch {
      ProjectWriter.log.notice("A report was not downloaded: \(error.localizedDescription, privacy: .public)")
      store.toast = NessieToast(deepText("reports.downloadFailed"))
    }
  }
}

/// The app's file viewer, for a project that has files to open.
private struct ReviewReportPreview: ViewModifier {
  @Binding var url: URL?
  let store: ReviewStore?
  let closed: () -> Void

  func body(content: Content) -> some View {
    if let store {
      content
        .filePreview($url, api: store.api)
        .onChange(of: url) { previous, next in
          if previous != nil && next == nil { closed() }
        }
    } else {
      content
    }
  }
}

/// Which report to make: its format, and its track when several reviewed.
private struct ReviewReportRequest: View {
  let store: ReviewStore
  let tracks: [String]
  let reviewID: String
  let done: () -> Void

  @State private var format = "html"
  @State private var track = ""
  @State private var sending = false
  @State private var failed = false

  private static let formats = [("html", "HTML"), ("json", "JSON"), ("markdown", "Markdown"), ("pdf", "PDF")]

  var body: some View {
    NessieFormField(deepText("reports.format")) {
      NessieSelect(
        deepText("reports.format"), selection: $format,
        options: Self.formats.map { NessieOption($0.0, $0.1) })
    }
    .nessiePageMargin()
    if tracks.count > 1 {
      NessieFormField(deepText("reports.track")) {
        NessieSelect(
          deepText("reports.track"), selection: $track,
          options: [NessieOption("", deepText("reports.allTracks"))]
            + tracks.map { NessieOption($0, reviewTrackName($0)) })
      }
      .nessiePageMargin()
    }
    if failed { NessieNotice(deepText("reports.generateFailed"), tone: .danger).nessiePageMargin() }
    NessieButton(deepText("reports.generate"), variant: .primary, fullWidth: true, isLoading: sending) {
      Task { await send() }
    }
    .nessiePageMargin()
  }

  @MainActor private func send() async {
    guard !sending else { return }
    sending = true
    failed = false
    defer { sending = false }
    var body: [String: Any] = ["format": format]
    if !track.isEmpty { body["track"] = track }
    if !reviewID.isEmpty { body["reviewId"] = reviewID }
    do {
      _ = try await store.api.get(store.path + "/reports", "POST", body)
      store.changed()
      done()
    } catch {
      ProjectWriter.log.notice("A report was not requested: \(error.localizedDescription, privacy: .public)")
      failed = true
    }
  }
}
