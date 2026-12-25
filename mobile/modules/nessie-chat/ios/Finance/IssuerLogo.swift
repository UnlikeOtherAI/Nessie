import CryptoKit
import NessieUI
import SwiftUI

private let logoLimit = 2 * 1024 * 1024

private func logoFailure(_ error: Error) -> String {
  if let failure = error as? DraftStateError { return failure.state }
  let failure = error as? ChatFailure
  if failure?.status == 403 { return "denied" }
  if failure?.status == 413 { return "too_large" }
  switch failure?.code {
  case "FINANCE_LOGO_TOO_LARGE", "STORAGE_QUOTA_EXCEEDED": return "too_large"
  case "FINANCE_LOGO_UNSUPPORTED_FORMAT": return "unsupported_format"
  case "FINANCE_LOGO_INVALID_DIMENSIONS": return "invalid_dimensions"
  case "FINANCE_LOGO_CORRUPT_IMAGE": return "corrupt_image"
  default: return "unavailable"
  }
}

private func checkLogo(_ source: ReceiptSource, _ logo: ChatValue) throws {
  let hash = SHA256.hash(data: source.bytes).map { String(format: "%02x", $0) }.joined()
  guard UUID(uuidString: logo["attachmentId"].text) != nil, source.bytes.count <= logoLimit,
    source.bytes.count == logo["byteLength"].count, hash == logo["sha256"].text,
    ["image/jpeg", "image/png"].contains(source.mime), source.mime == logo["mimeType"].text,
    (16...4096).contains(logo["width"].count), (16...4096).contains(logo["height"].count)
  else { throw DraftStateError("corrupt_image") }
}

struct IssuerLogo: View {
  let read: IssuerRead
  @ObservedObject var journal: IssuerJournal
  let current: () -> Bool
  @EnvironmentObject private var files: FinanceFiles
  @State private var uploading = false
  @State private var problem = ""
  @State private var image: ReceiptSource?
  private var logo: ChatValue { journal.form["logo"] }
  private var path: String { "/api/v1/finance/native/issuer/logo" }

  var body: some View {
    NessieSection(issuerCopy("appearance.logoTitle")) {
      NessieNotice(issuerCopy("appearance.logoHint"))
      if logo == .null { NessieNotice(issuerCopy("appearance.noLogo")) } else {
        if let image { FinanceOriginalPreview(file: image).id(logo) }
        NessieNotice(issuerCopy("appearance.logoMeta", [
          "width": String(logo["width"].count), "height": String(logo["height"].count),
          "kb": String((logo["byteLength"].count + 1023) / 1024)
        ]))
      }
      if read.admin { controls.disabled(!journal.editable || uploading) }
      if uploading { NessieSpinner(issuerCopy("loading")) }
      if files.failed { NessieNotice(issuerCopy("appearance.logoErrors.unsupported_format")) }
      if !problem.isEmpty { NessieNotice(issuerCopy("appearance.logoErrors." + problem)) }
    }.task(id: logo) { await load(logo) }
  }

  @ViewBuilder private var controls: some View {
    NessieButton(issuerCopy(logo == .null ? "appearance.uploadLogo" : "appearance.replaceLogo")) {
      files.logoTarget = read.target
      files.failed = false
      files.selection = nil
      files.picking = true
    }
    if logo != .null {
      NessieButton(issuerCopy("appearance.removeLogo")) {
        journal.change(read, fields: ["logo": .null])
        problem = ""
      }
    }
    if let source = files.selection, read.target == files.logoTarget {
      NessieButton(issuerCopy("appearance.uploadLogo") + " · " + source.filename, variant: .primary) {
        upload(source)
      }
      NessieButton(issuerCopy("remove")) { files.selection = nil }
    }
  }

  private func load(_ metadata: ChatValue) async {
    image = nil
    let attachment = metadata["attachmentId"].text
    guard read.view, UUID(uuidString: attachment) != nil, current() else { return }
    do {
      let bytes = try await read.session.api.bytes(read.books.entities.path(path + "/" + attachment))
      let file = try ReceiptSource(name: issuerCopy("appearance.logoAlt"), data: bytes)
      try checkLogo(file, metadata)
      if current(), metadata == logo, !Task.isCancelled { image = file }
    } catch { if !Task.isCancelled { problem = logoFailure(error) } }
  }

  private func upload(_ file: ReceiptSource) {
    guard !uploading, current(), read.admin, journal.editable, read.target == files.logoTarget else { return }
    uploading = true
    problem = ""
    Task {
      defer { uploading = false }
      do {
        guard file.bytes.count <= logoLimit else { throw DraftStateError("too_large") }
        guard ["image/png", "image/jpeg"].contains(file.mime) else { throw DraftStateError("unsupported_format") }
        let name = file.mime == "image/png" ? "invoice-logo.png" : "invoice-logo.jpg"
        let result = try await read.session.api.upload(file.bytes, name: name, mime: file.mime,
                                                      path: read.books.entities.path(path))
        try checkLogo(file, result)
        guard current(), journal.editable else { return }
        journal.change(read, fields: ["logo": result])
        files.selection = nil
      } catch { problem = logoFailure(error) }
    }
  }
}
