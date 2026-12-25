import NessieUI
import SwiftUI
import UniformTypeIdentifiers

private let importSourcesRoot = "/api/v1/comms/import-sources"
private let importDocumentsRoot = "/api/v1/comms/customer-imports/sources"
private let linkedInExportURL = URL(string: "https://www.linkedin.com/mypreferences/d/download-my-data")

typealias ContactsImportRun = @MainActor (@escaping @MainActor () async throws -> Void) -> Void

/// By hand, a file or another service, or pasted text: what the web's Add contacts offers. HubSpot is
/// not offered here, as on the web: agents own transfers through its connector.
struct ContactsImportSources: View {
  let api: ChatAPI
  let busy: Bool
  let byHand: () -> Void
  let run: ContactsImportRun
  let start: ([String: Any]) async throws -> Void
  @Environment(\.openURL) private var openURL
  @State private var options: ChatValue = .null
  @State private var source = "file"
  @State private var pasted = ""
  @State private var picking = false
  @State private var documents: [ChatValue] = []
  @State private var documentsRead = false
  @State private var search = ""
  @State private var docCursor = ""
  @State private var audiences: [ChatValue]?
  @State private var audience = ""

  private var offered: [String] {
    ["file", "linkedin"] + ["mailchimp", "text"].filter { options[$0]["available"].yes }
  }

  var body: some View {
    ContactsImportHint(text: contactsText("add.lead"))
    Button(contactsText("add.ways.hand"), action: byHand)
    Picker(contactsText("add.sources.label"), selection: $source) {
      ForEach(offered, id: \.self) { key in
        Text(contactsText(key == "text" ? "add.ways.paste" : "add.sources." + key)).tag(key)
      }
    }
    .disabled(busy)
    .task {
      run {
        options = try await api.get(importSourcesRoot)
        try await readDocuments(false)
      }
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: allowedTypes) { result in upload(result) }
    switch source {
    case "linkedin": linkedIn
    case "mailchimp": mailchimp
    case "text": paste
    default: file
    }
  }

  private var allowedTypes: [UTType] {
    let extensions = ["csv", "tsv", "txt", "xlsx", "xls", "xlsm", "xlsb", "ods"]
    return (source == "linkedin" ? extensions + ["zip"] : extensions).compactMap { UTType(filenameExtension: $0) }
  }

  @ViewBuilder private var file: some View {
    ContactsImportHint(text: contactsFill("add.file.text", ["rows": 10_000.formatted(.number.locale(chatLocale()))]))
    Button(contactsText("add.file.chooseMobile")) { picking = true }.disabled(busy)
    ContactsImportHint(text: contactsText("add.file.formats"))
    Section(contactsText("add.file.fromDocuments")) {
      TextField(contactsText("import.documentSearch"), text: $search)
        .onSubmit { run { try await readDocuments(false) } }
      if documentsRead && documents.isEmpty { ContactsImportHint(text: contactsText("import.noSources")) }
      ForEach(documents, id: \.self) { row in
        // One exact saved version is read, so each row says when that was.
        NessieListRow(
          row.label, subtitle: contactsFill("import.saved", ["time": DevTime.dateTime(row["savedAt"].text)])
        ) {
          run {
            try await start(["kind": "document", "pageId": row["pageId"].text, "versionId": row["versionId"].text])
          }
        }
      }
      if !docCursor.isEmpty {
        Button(contactsText("import.moreSources")) { run { try await readDocuments(true) } }
      }
    }
    .disabled(busy)
  }

  @ViewBuilder private var linkedIn: some View {
    if options["linkedin"]["available"].yes {
      ContactsImportHint(text: contactsText("add.linkedin.signInText"))
      ContactsImportSignIn(api: api, provider: "linkedin", service: "LinkedIn", busy: busy, run: run) { session, _ in
        Text(contactsText("add.linkedin.connected"))
        Button(contactsText("add.continue")) {
          run { try await start(["kind": "linkedin", "sessionId": session]) }
        }.disabled(busy)
      }
      ContactsImportHint(text: contactsText("add.linkedin.elsewhere"))
    } else {
      ContactsImportHint(text: contactsText("add.linkedin.text"))
    }
    ForEach(Array(["open", "request", "drop"].enumerated()), id: \.element) { index, step in
      Text(String(index + 1) + ". " + contactsPlainWords(contactsText("add.linkedin.steps." + step)))
    }
    Button(contactsFill("add.signIn.open", ["service": "LinkedIn"])) {
      if let linkedInExportURL { openURL(linkedInExportURL) }
    }
    ContactsImportHint(text: contactsText("add.linkedin.emails"))
    Button(contactsText("add.file.chooseMobile")) { picking = true }.disabled(busy)
    ContactsImportHint(text: contactsText("add.linkedin.formats"))
  }

  @ViewBuilder private var mailchimp: some View {
    ContactsImportSignIn(
      api: api, provider: "mailchimp", service: "Mailchimp", busy: busy, run: run
    ) { session, account in
      Text(account.isEmpty ? contactsText("add.mailchimp.connected")
        : contactsFill("add.mailchimp.connectedAs", ["account": account]))
      mailchimpAudiences(session)
    }
    ContactsImportHint(text: contactsText("add.mailchimp.readOnly"))
  }

  @ViewBuilder private func mailchimpAudiences(_ session: String) -> some View {
    if let audiences {
      if audiences.isEmpty {
        Text(contactsText("add.mailchimp.noAudiences"))
      } else {
        Picker(contactsText("add.mailchimp.audience"), selection: $audience) {
          Text(contactsText("add.mailchimp.chooseAudience")).tag("")
          ForEach(audiences, id: \.id) { row in
            Text(row["count"] == .null ? row.label
              : contactsFill("add.countedChoice", ["name": row.label, "count": String(row["count"].count)]))
              .tag(row.id)
          }
        }
        Button(contactsText("add.continue")) {
          run { try await start(["kind": "mailchimp", "sessionId": session, "audienceId": audience]) }
        }.disabled(busy || audience.isEmpty)
      }
    } else {
      Button(contactsText("add.mailchimp.chooseAudience")) { readAudiences(session) }
        .disabled(busy)
        .task { readAudiences(session) }
    }
  }

  @MainActor private func readAudiences(_ session: String) {
    run {
      let path = importSourcesRoot + "/sessions/" + contactsID(session) + "/audiences"
      audiences = try await api.get(path)["choices"].items
    }
  }

  @ViewBuilder private var paste: some View {
    ContactsImportHint(text: contactsText("add.paste.text"))
    TextField(contactsText("add.paste.placeholder"), text: $pasted, axis: .vertical).lineLimit(8...20)
    if pasted.count > 30_000 { Text(contactsText("import.errors.textTooLong")).foregroundStyle(.red) }
    Button(contactsText("add.paste.find")) { run { try await start(["kind": "text", "text": pasted]) } }
      .disabled(busy || pasted.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || pasted.count > 30_000)
  }

  @MainActor private func upload(_ result: Result<URL, Error>) {
    run {
      let url = try result.get()
      let scope = url.startAccessingSecurityScopedResource()
      defer { if scope { url.stopAccessingSecurityScopedResource() } }
      guard let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize else {
        throw ContactsImportRefusal(key: "source")
      }
      if size > 8 * 1024 * 1024 { throw ContactsImportRefusal(key: "limits") }
      if size == 0 { throw ContactsImportRefusal(key: "empty") }
      try await start([
        "kind": "upload", "filename": url.lastPathComponent,
        "contentBase64": try Data(contentsOf: url).base64EncodedString()
      ])
    }
  }

  private func readDocuments(_ more: Bool) async throws {
    do {
      let query = ["query": search, "cursor": more ? docCursor : ""]
      let result = try await api.get(contactsURL(importDocumentsRoot, query))
      documents = (more ? documents : []) + result["sources"].items
      docCursor = result["nextCursor"].text
      documentsRead = true
    } catch { throw ContactsImportRefusal(key: "sources") }
  }
}

/// A sign-in to another service: the button, the wait while its window is open, and why it did not work.
private struct ContactsImportSignIn<Connected: View>: View {
  let api: ChatAPI
  let provider: String
  let service: String
  let busy: Bool
  let run: ContactsImportRun
  @ViewBuilder let connected: (String, String) -> Connected
  @Environment(\.openURL) private var openURL
  @State private var session = ""
  @State private var address: URL?
  @State private var account: String?
  @State private var failure = ""
  private var waiting: Bool { !session.isEmpty && failure.isEmpty && account == nil }

  var body: some View {
    if let account {
      connected(session, account)
    } else {
      if !failure.isEmpty {
        Text(contactsFill("add.signIn.failed." + failure, ["service": service])).foregroundStyle(.red)
      }
      Button(contactsFill(label, ["service": service])) { connect() }
        .disabled(busy || waiting)
        .task(id: session) { await poll() }
      if waiting, let address {
        Button(contactsFill("add.signIn.open", ["service": service])) { openURL(address) }
      }
    }
  }

  private var label: String {
    if waiting { return "add.signIn.waiting" }
    return failure.isEmpty ? "add.signIn.connect" : "add.signIn.again"
  }

  @MainActor private func connect() {
    run {
      failure = ""; session = ""
      let start: ChatValue
      do {
        start = try await api.get(importSourcesRoot + "/" + provider + "/connect", "POST", [:])
      } catch {
        failure = "unavailable"
        return
      }
      guard let url = URL(string: start["authorizeUrl"].text), url.scheme == "https" else {
        failure = "unavailable"
        return
      }
      address = url
      session = start["sessionId"].text
      openURL(url)
    }
  }

  @MainActor private func poll() async {
    while waiting {
      do {
        try await Task.sleep(nanoseconds: 1_500_000_000)
        let result = try await api.get(importSourcesRoot + "/sessions/" + contactsID(session))
        try Task.checkCancellation()
        switch result["status"].text {
        case "pending": continue
        case "authorized": account = result["account"].text
        case "closed": session = ""
        case "expired": failure = "expired"
        default: failure = result["failure"].text.isEmpty ? "provider_error" : result["failure"].text
        }
        return
      } catch {
        if !Task.isCancelled { failure = "unavailable" }
        return
      }
    }
  }
}
