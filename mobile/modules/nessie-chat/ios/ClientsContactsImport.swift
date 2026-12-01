import SwiftUI
import UniformTypeIdentifiers

/// A staged import stays addressable by its batch ID. Only an explicit Add or Resume
/// writes CRM records. Closing the sheet stops issuing execution pages.
struct ContactsImport: View {
  let api: ChatAPI
  let location: ContactsRoute
  let lists: [ChatValue]
  let authority: ChatValue
  let navigate: (String) -> Void
  @Environment(\.openURL) private var openURL
  @State private var batch: ChatValue = .null
  @State private var options: ChatValue = .null
  @State private var source = "file"
  @State private var pasted = ""
  @State private var picking = false
  @State private var byHand = false
  @State private var report: ContactsImportReport?
  @State private var exporting = false
  @State private var documents: [ChatValue] = []
  @State private var search = ""
  @State private var docCursor = ""
  @State private var accounts: [ChatValue] = []
  @State private var externalID = ""
  @State private var session = ""
  @State private var authorized = false
  @State private var people: [ChatValue] = []
  @State private var findPerson = ""
  @State private var onlyProblems = false
  @State private var included: Set<Int> = []
  @State private var list = ""
  @State private var map: [Int:String] = [:]
  @State private var newLabels: [Int:String] = [:]
  @State private var worksheet = ""
  @State private var headerRow = 1
  @State private var mapping = false
  @State private var busy = false
  @State private var work: Task<Void,Never>?
  @State private var pause = false
  @State private var error = ""
  @State private var discard = false
  let root = "/api/comms/customer-imports"
  var path: String { root + "/" + contactsID(batch.id) }
  var state: String { batch["state"].text }
  var terminal: Bool { ["completed","expired","cancelled"].contains(state) }
  var started: Bool { ["ready","importing"].contains(state) || batch["counts"]["pending"].count < batch["counts"]["total"].count && !batch["rows"].items.isEmpty }
  var body: some View {
    NavigationStack {
      Form {
        if batch == .null && location["importId"].isEmpty { sources }
        else if batch != .null {
          Text(batch["source"]["filename"].text.isEmpty ? batch["source"]["label"].text : batch["source"]["filename"].text)
          if !batch["notice"]["message"].text.isEmpty { Text(batch["notice"]["message"].text) }
          if ["approval_required","input_required","denied","blocked","expired","cancelled"].contains(state) {
            Text(contactsText("import.states." + state))
          }
          if terminal { receipts }
          else if started || state == "blocked" {
            Text(contactsText("add.adding.progress").replacingOccurrences(of:"{{added}}",with:String(batch["counts"]["total"].count - batch["counts"]["pending"].count)).replacingOccurrences(of:"{{total}}",with:String(batch["counts"]["total"].count)))
            if busy { Button(contactsText("import.pause")) { pause = true } }
            else { Button(contactsText("import.resume")) { run { try await execute() } } }
          } else if state == "reading" || state == "source" {
            Button(contactsText("import.retry")) { run { try await prepare() } }.disabled(busy)
          } else if mapping || batch["mappingHash"].text.isEmpty { columns }
          else { review }
          if !terminal && !busy { Button(contactsText("add.adding.discard"), role: .destructive) { discard = true } }
        }
        if busy { ProgressView() }
        if !error.isEmpty {
          Text(error).foregroundStyle(.red)
          if !location["importId"].isEmpty { Button(contactsText("import.retry")) { run { try await restore() } }.disabled(busy) }
        }
      }
      .navigationTitle(contactsText("add.title"))
      .toolbar { Button(contactsText("add.done.close")) {
        pause = true
        navigate(location.updating(["importId": terminal ? "" : batch.id, "add":"", "pauseImport": terminal || batch.id.isEmpty ? "" : "1"]))
      }.disabled(busy && !started) }
    }
    .interactiveDismissDisabled()
    .sheet(isPresented:$byHand) {
      ContactsRecordEditor(api:api,authority:authority,contact:.null,listID:location["list"]) { path in
        byHand = false
        if let path { navigate(path) }
      }
    }
    .task {
      list = location["list"]
      run {
        if !location["importId"].isEmpty { try await restore() }
        else { options = try await api.get("/api/comms/import-sources"); try await readDocuments(false) }
      }
    }
    .onDisappear { pause = true; work?.cancel() }
    .task(id:session) {
      guard !session.isEmpty else { return }
      do {
        while !authorized {
          try await Task.sleep(nanoseconds:1_500_000_000)
          try await checkSession()
        }
      } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
    .fileExporter(isPresented:$exporting,document:report,contentType:.commaSeparatedText,defaultFilename:"contacts") { result in
      if case let .failure(failure) = result { error = failure.localizedDescription }
      report = nil
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: ["csv","xlsx","xls","ods","zip"].compactMap { UTType(filenameExtension:$0) }) { result in
      run {
        let url = try result.get()
        let scope = url.startAccessingSecurityScopedResource()
        defer { if scope { url.stopAccessingSecurityScopedResource() } }
        guard let size = try url.resourceValues(forKeys:[.fileSizeKey]).fileSize, size <= 8*1024*1024 else { throw ChatFailure(message: contactsText("import.errors.limits")) }
        try await start(["kind":"upload","filename":url.lastPathComponent,"contentBase64":try Data(contentsOf:url).base64EncodedString()])
      }
    }
    .confirmationDialog(contactsText("add.adding.discard"), isPresented: $discard, titleVisibility:.visible) {
      Button(contactsText("add.adding.discard"), role:.destructive) { run { batch = try await api.get(path + "/cancel","POST",[:]); navigate(location.updating(["importId":"","add":"","pauseImport":""])) } }
    }
  }
  @ViewBuilder var sources: some View {
    Button(contactsText("add.ways.hand")) { byHand = true }
    Picker(contactsText("add.sources.label"), selection: $source) {
      ForEach(["file","text","hubspot","mailchimp","linkedin"].filter { $0 == "file" || options[$0]["available"].yes || options[$0]["state"].text == "ready" }, id:\.self) { key in
        Text(key == "text" ? contactsText("add.paste.label") : contactsText("add.sources." + key)).tag(key)
      }
    }.disabled(busy).onChange(of:source) { _ in
      session = ""; authorized = false; externalID = ""; accounts = []
      if source == "hubspot" { run { accounts = try await api.get("/api/comms/import-sources/hubspot/lists")["choices"].items } }
    }
    if source == "file" {
      Button(contactsText("add.file.title")) { picking = true }.disabled(busy)
      Section(contactsText("import.document")) {
        TextField(contactsText("import.documentSearch"), text:$search).onSubmit { run { try await readDocuments(false) } }
        ForEach(documents,id:\.self) { row in Button(row.label) { run { try await start(["kind":"document","pageId":row["pageId"].text,"versionId":row["versionId"].text]) } } }
        if !docCursor.isEmpty { Button(contactsText("import.moreSources")) { run { try await readDocuments(true) } } }
      }.disabled(busy)
    } else if source == "text" {
      TextField(contactsText("add.paste.placeholder"),text:$pasted,axis:.vertical)
      Button(contactsText("add.paste.find")) { run { try await start(["kind":"text","text":pasted]) } }.disabled(busy || pasted.isEmpty || pasted.count > 30000)
    } else {
      if source != "hubspot" && !authorized {
        Button(contactsText("add.sources." + source)) {
          run {
            let auth = try await api.get("/api/comms/import-sources/" + source + "/connect","POST",[:])
            guard let url = URL(string:auth["authorizeUrl"].text), url.scheme == "https" else { throw ChatFailure(message:contactsText("contacts.unavailable")) }
            session = auth["sessionId"].text
            openURL(url)
          }
        }.disabled(busy)
        if !session.isEmpty { Text(contactsText("add.signIn.waiting").replacingOccurrences(of:"{{service}}",with:contactsText("add.sources." + source))) }
      } else {
        if source != "linkedin" {
          Picker(contactsText("lists.title"), selection:$externalID) {
            Text("—").tag("")
            ForEach(accounts,id:\.id) { Text($0.label).tag($0.id) }
          }
        }
        Button(contactsText("add.paste.find")) {
          run {
            var input: [String:Any] = ["kind":source]
            if source == "hubspot" { input["listId"] = externalID.isEmpty ? NSNull() as Any : externalID }
            else { input["sessionId"] = session; if source == "mailchimp" { input["audienceId"] = externalID } }
            try await start(input)
          }
        }.disabled(busy || source == "mailchimp" && externalID.isEmpty)
      }
    }
  }
  func checkSession() async throws {
    let path = "/api/comms/import-sources/sessions/" + contactsID(session)
    let result = try await api.get(path)
    try Task.checkCancellation()
    if result["status"].text == "pending" { return }
    guard result["status"].text == "authorized" else { throw ChatFailure(message:contactsText("add.signIn.failed.unavailable").replacingOccurrences(of:"{{service}}",with:contactsText("add.sources." + source))) }
    authorized = true
    if source == "mailchimp" { accounts = try await api.get(path + "/audiences")["choices"].items }
  }
  func readDocuments(_ more: Bool) async throws {
    let result = try await api.get(contactsURL(root + "/sources",["query":search,"cursor":more ? docCursor : ""]))
    documents = (more ? documents : []) + result["sources"].items; docCursor = result["nextCursor"].text
  }
  func start(_ source: [String:Any]) async throws {
    guard authority["teamId"].text == api.teamID else { throw ChatFailure(message:contactsText("contacts.unavailable")) }
    let created = try await api.get(root,"POST",["source":source,"teamId":api.teamID,"destinationConfirmed":true])
    navigate(location.updating(["importId":created.id,"add":"","pauseImport":""]))
  }
  func restore() async throws {
    let restored = try await api.get(root + "/" + contactsID(location["importId"]))
    guard restored["teamId"].text == api.teamID else {
      navigate(location.updating(["importId":"","pauseImport":"","add":""]))
      return
    }
    batch = restored
    if !batch["listId"].text.isEmpty { list = batch["listId"].text }
    try await prepare()
  }
  func prepare() async throws {
    while state == "reading" {
      try Task.checkCancellation()
      batch = try await api.get(path + "/read","POST",[:])
    }
    if state == "source" { batch = try await api.get(path + "/prepare","POST",[:]) }
    syncColumns()
    if !terminal && !started && !batch["mappingHash"].text.isEmpty { try await readPeople() }
  }
  func syncColumns() {
    worksheet = batch["selection"]["sheet"].text
    if worksheet.isEmpty { worksheet = batch["sheets"].items.first?["name"].text ?? "" }
    headerRow = max(1,batch["selection"]["headerRow"].count)
    map = [:]; newLabels = [:]
    for entry in batch["mappings"].items {
      let index = entry["column"].count, dest = entry["destination"]
      map[index] = dest["kind"].text == "new" ? "+new" : dest["key"].text
      if dest["kind"].text == "new" { newLabels[index] = dest.label }
    }
  }
  func readPeople() async throws {
    var cursor = 0
    var rows: [ChatValue] = []
    repeat {
      let result = try await api.get(path + "/people?afterOrdinal=" + String(cursor))
      rows += result["people"].items
      let next = result["nextCursor"].count
      guard next == 0 || next > cursor else { throw ChatFailure(message:contactsText("contacts.loadFailed")) }
      cursor = next
    } while cursor > 0 && !Task.isCancelled
    try Task.checkCancellation()
    people = rows; included = Set(rows.filter { $0["issue"] == .null }.map { $0["ordinal"].count })
  }
  @ViewBuilder var columns: some View {
    if !batch["sheets"].items.isEmpty {
      Picker(contactsText("import.sheet"), selection:$worksheet) {
        ForEach(batch["sheets"].items,id:\.self) { Text($0["name"].text).tag($0["name"].text) }
      }
      Stepper(contactsText("import.headerRow") + " · " + String(headerRow), value:$headerRow,in:1...10000)
      Button(contactsText("import.changeSheet")) { run {
        batch = try await api.get(path + "/preview","POST",["sheet":worksheet,"headerRow":headerRow]); syncColumns()
      } }
    }
    ForEach(batch["columns"].items,id:\.self) { row in
      let index = row["index"].count
      Picker(row["header"].text.isEmpty ? String(index + 1) : row["header"].text,selection:Binding(get:{ map[index] ?? "" }, set:{ map[index] = $0 })) {
        Text(contactsText("import.leaveOut")).tag("")
        ForEach(batch["properties"].items.filter { $0["writable"].yes },id:\.self) { Text($0.label).tag($0["key"].text) }
        Text(contactsText("import.newDetail")).tag("+new")
      }
      if map[index] == "+new" {
        TextField(contactsText("import.newDetailName"),text:Binding(get:{ newLabels[index] ?? "" },set:{ newLabels[index] = $0 }))
      }
    }
    Button(contactsText("fields.save")) {
      run {
        let mappings = batch["columns"].items.map { row -> [String:Any] in
          let index = row["index"].count, key = map[index] ?? ""
          var dest = key.isEmpty ? ["kind":"ignore"] : ["kind":"existing","key":key]
          if key == "+new" {
            let label = newLabels[index]?.trimmingCharacters(in:.whitespacesAndNewlines) ?? ""
            let previous = batch["mappings"].items.first { $0["column"].count == index }?["destination"]
            let slug = label.folding(options:.diacriticInsensitive,locale:Locale(identifier:"en_US_POSIX")).lowercased()
              .replacingOccurrences(of:"[^a-z0-9]+",with:"_",options:.regularExpression).trimmingCharacters(in:CharacterSet(charactersIn:"_"))
            let derived = slug.range(of:"^[a-z]",options:.regularExpression) == nil ? "field_" + String(index + 1) : String((slug.count == 1 ? slug + "_field" : slug).prefix(63))
            dest = ["kind":"new","label":label,"key":previous?["kind"].text == "new" && previous?.label == label ? previous?["key"].text ?? derived : derived]
          }
          return ["column":index,"destination":dest]
        }
        batch = try await api.get(path + "/mapping","PUT",["mappings":mappings])
        batch = try await api.get(path + "/validate","POST",[:])
        try await readPeople(); mapping = false
      }
    }.disabled(busy)
  }
  @ViewBuilder var review: some View {
    ContactsDestinationList(api:api, lists:lists, selected:$list,busy:$busy).disabled(busy)
    Button(contactsText("add.review.columnsChangeLabel")) { mapping = true }
    TextField(contactsText("add.review.search"),text:$findPerson)
    if people.contains(where:{ $0["issue"] != .null }) {
      Toggle(contactsText("add.review.problems").replacingOccurrences(of:"{{shown}}",with:String(people.filter { $0["issue"] != .null }.count)),isOn:$onlyProblems)
    }
    HStack {
      Button(contactsText("add.review.tickAll")) { included = Set(people.filter { $0["issue"] == .null }.map { $0["ordinal"].count }) }
      Spacer()
      Button(contactsText("add.review.untickAll")) { included.removeAll() }
    }.disabled(busy).buttonStyle(.borderless)
    ForEach(people.filter { person in
      (!onlyProblems || person["issue"] != .null) && (findPerson.isEmpty ||
        ([person.label] + person["details"].items.map(\.text)).joined(separator:" ").localizedCaseInsensitiveContains(findPerson))
    },id:\.self) { row in
      let ordinal = row["ordinal"].count
      Toggle(isOn:Binding(get:{ included.contains(ordinal) },set:{ yes in if yes { included.insert(ordinal) } else { included.remove(ordinal) } })) {
        VStack(alignment:.leading) {
          Text(row.label.isEmpty ? contactsText("add.review.noName") : row.label)
          Text((row["details"].items.map(\.text) + [row["issue"]["reason"].text]).filter { !$0.isEmpty }.joined(separator:" · ")).font(.caption)
        }
      }.disabled(row["issue"] != .null || busy)
    }
    Button(contactsText("add.review.add").replacingOccurrences(of:"{{shown}}",with:String(included.count))) {
      run {
        batch = try await api.get(path + "/choice","PUT",["includedOrdinals":included.sorted(),"listId":list.isEmpty ? NSNull() as Any : list])
        batch = try await api.get(path + "/confirm","POST",[:])
        if state == "ready" { try await execute() }
      }
    }.disabled(busy || included.isEmpty)
  }
  func execute() async throws {
    pause = false
    repeat {
      try Task.checkCancellation()
      batch = try await api.get(path + "/execute-next-page","POST",["mappingHash":batch["mappingHash"].text])
    } while !pause && ["ready","importing"].contains(state) && batch["counts"]["pending"].count > 0
  }
  @ViewBuilder var receipts: some View {
    Text(contactsText("add.done.title").replacingOccurrences(of:"{{shown}}",with:String(batch["counts"]["imported"].count)))
    if ["invalid","failed","uncertain","skipped"].contains(where:{ batch["counts"][$0].count > 0 }) {
      Button(contactsText("import.downloadIssues")) { run {
        report = ContactsImportReport(data:try await api.bytes(path + "/issues.csv")); exporting = true
      } }
    }
    ForEach(batch["rows"].items,id:\.self) { row in
      if row["reason"] != .null { Text(row["reason"].text) }
      if row["retryEligible"].yes {
        Button(contactsText("import.retryRow")) { run { batch = try await api.get(path + "/retry-row","POST",["mappingHash":batch["mappingHash"].text,"ordinal":row["ordinal"].count]) } }
      }
      if row["recordKey"] != .null { Button(contactsText("import.openRecord")) { navigate(personRoute(row["recordKey"])) } }
    }
    if batch["nextRowCursor"].count > 0 {
      Button(contactsText("profiles.showMore")) { run {
        let more = try await api.get(path + "?afterOrdinal=" + String(batch["nextRowCursor"].count))
        if case var .object(fields) = more {
          fields["rows"] = .array(batch["rows"].items + more["rows"].items); batch = .object(fields)
        }
      } }
    }
    if !batch["listId"].text.isEmpty {
      Button(contactsText("lists.openAll")) { navigate(contactsURL(location.path,["view":"people","list":batch["listId"].text])) }
    }
  }
  @MainActor func run(_ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }; busy = true; error = ""
    work = Task { defer { busy = false }; do { try await operation() } catch { if !Task.isCancelled { self.error = error.localizedDescription } } }
  }
}

private struct ContactsImportReport: FileDocument {
  static var readableContentTypes: [UTType] { [.commaSeparatedText] }
  let data: Data
  init(data: Data) { self.data = data }
  init(configuration: ReadConfiguration) throws {
    guard let contents = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
    data = contents
  }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents:data) }
}
