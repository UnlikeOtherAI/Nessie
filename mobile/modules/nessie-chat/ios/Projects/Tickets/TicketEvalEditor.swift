import NessieUI
import SwiftUI

/// Making or changing an eval: what to check, how, and where it leads. It is saved as one change
/// when the editor's action is pressed, and stays open with the refusal when that is refused.
struct TicketEvalEditor: View {
  @ObservedObject private var store: TicketStore
  /// The eval as it stands; one with no id is being made.
  private let eval: ChatValue
  private let close: () -> Void

  @State private var title: String
  @State private var description: String
  @State private var links: [TicketEvalLink]
  @State private var method: String
  @State private var path: String
  @State private var expected: String
  @State private var block: String
  @State private var attempted = false

  private static let limit = 10

  init(store: TicketStore, eval: ChatValue, close: @escaping () -> Void) {
    self.store = store
    self.eval = eval
    self.close = close
    let live = eval["liveVerification"]
    _title = State(initialValue: eval["title"].text)
    _description = State(initialValue: eval["description"].text)
    _links = State(initialValue: eval["links"].items.map(TicketEvalLink.init))
    _method = State(initialValue: live["method"].text)
    _path = State(initialValue: live["path"].text)
    _expected = State(initialValue: live["expectedText"].text)
    _block = State(initialValue: live["possibleBlock"].text)
  }

  private var isCreate: Bool { eval["id"].text.isEmpty }
  private var titleHeld: Bool { attempted && title.trimmingCharacters(in: .whitespaces).isEmpty }
  private var linksValid: Bool { links.allSatisfy { TicketEvalRule.valid($0.url) } }
  private var probeValid: Bool {
    method != "http_get"
      || (TicketEvalRule.valid(path) && path.hasPrefix("/") && !path.contains("#") && !expected.isEmpty)
  }
  private var canSave: Bool { !titleHeld && linksValid && probeValid }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let refusal = store.refusal { NessieNotice(refusal, tone: .danger).nessiePageMargin() }
      NessieFormField(ticketsText("evals.evalTitle"), isRequired: true,
                      error: titleHeld ? ticketsText("evals.titleRequired") : nil) {
        NessieTextField(ticketsText("evals.newEvalPlaceholder"), text: $title, hasError: titleHeld)
          .accessibilityIdentifier("nessie.native.ticket.eval.title")
      }
      .nessiePageMargin()
      NessieFormField(ticketsText("evals.description")) {
        NessieTextArea(ticketsText("evals.descriptionPlaceholder"), text: $description)
      }
      .nessiePageMargin()
      declarationFields
      linkFields
    }
    .safeAreaInset(edge: .bottom) {
      NessieButton(
        projectsText(isCreate ? "evals.add" : "evals.doneEditing"), variant: .primary, fullWidth: true,
        isLoading: store.writing, action: save
      )
      .disabled(!canSave || store.writing)
      .nessiePageMargin()
    }
  }

  /// How a live check is made (`LiveEvalDeclaration`): a page that answers, a sandbox ticket, or a flow
  /// a person performs. Declared once, it stays.
  @ViewBuilder private var declarationFields: some View {
    NessieFormField(ticketsText("verification.evalMethod")) {
      NessieSelect(ticketsText("verification.evalChecklist"), selection: Binding(
        get: { method.isEmpty ? nil : method }, set: { method = $0 ?? "" }), options: methodOptions)
    }
    .nessiePageMargin()
    if method == "http_get" {
      NessieFormField(ticketsText("verification.evalPath")) {
        NessieTextField("/", text: $path, hasError: attempted && !probeValid)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
      }
      .nessiePageMargin()
      NessieFormField(ticketsText("verification.evalExpectedText")) {
        NessieTextField("", text: $expected, hasError: attempted && !probeValid)
      }
      .nessiePageMargin()
    }
    if method == "observed_flow" {
      NessieFormField(ticketsText("verification.evalPossibleBlock")) {
        NessieSelect(ticketsText("verification.none"), selection: Binding(
          get: { block.isEmpty ? nil : block }, set: { block = $0 ?? "" }), options: blockOptions)
      }
      .nessiePageMargin()
    }
  }

  /// An eval that already declares a live check keeps it, so the plain checklist is not offered again.
  private var methodOptions: [NessieOption<String>] {
    let plain = eval["liveVerification"] == .null ? [NessieOption("", ticketsText("verification.evalChecklist"))] : []
    return plain
      + [NessieOption("http_get", ticketsText("verification.evalHttp")),
         NessieOption("sandbox_ticket", ticketsText("verification.evalSandbox")),
         NessieOption("observed_flow", ticketsText("verification.evalObserved"))]
  }

  private var blockOptions: [NessieOption<String>] {
    [NessieOption("", ticketsText("verification.none")),
     NessieOption("human_click", ticketsText("verification.reasons.human_click")),
     NessieOption("hardware", ticketsText("verification.reasons.hardware")),
     NessieOption("external_credential", ticketsText("verification.reasons.external_credential"))]
  }

  @ViewBuilder private var linkFields: some View {
    NessieSectionHeader(ticketsText("evals.links"))
    NessieSection {
      ForEach(Array(links.enumerated()), id: \.element.id) { index, link in
        linkField(link, number: index + 1)
      }
      if links.count < Self.limit {
        NessieListRow(ticketsText("evals.addLink"), leading: .icon(.plus, tone: .accent)) {
          links.append(TicketEvalLink(title: "", url: ""))
        }
      }
    }
  }

  private func linkField(_ link: TicketEvalLink, number: Int) -> some View {
    let valid = TicketEvalRule.valid(link.url)
    let position = links.firstIndex { $0.id == link.id }
    return HStack(alignment: .top, spacing: NessieSpace.s8) {
      NessieFormField(
        ticketsText("evals.linkUrlFor", ["number": String(number)]),
        error: attempted && !valid ? ticketsText("evals.linkUrlInvalid") : nil
      ) {
        NessieTextField(ticketsText("evals.linkUrlPlaceholder"), text: binding(position, \.url),
                        hasError: attempted && !valid)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
        NessieTextField(ticketsText("evals.linkLabelFor", ["number": String(number)]), text: binding(position, \.title))
          .padding(.top, NessieSpace.s8)
      }
      .padding(.vertical, NessieSpace.s8)
      NessieIconButton(.close, label: ticketsText("evals.removeLink", ["number": String(number)]), size: .compact) {
        links.removeAll { $0.id == link.id }
      }
      .padding(.trailing, NessieSpace.s16)
      .padding(.top, NessieSpace.s16)
    }
  }

  /// One word of one link, by where the link sits in the list.
  private func binding(_ position: Int?, _ keyPath: WritableKeyPath<TicketEvalLink, String>) -> Binding<String> {
    Binding(
      get: { position.flatMap { links.indices.contains($0) ? links[$0][keyPath: keyPath] : nil } ?? "" },
      set: { value in if let position, links.indices.contains(position) { links[position][keyPath: keyPath] = value } })
  }

  /// The declaration as the server reads it; nil for a tick box a person ticks.
  private var declaration: [String: Any]? {
    switch method {
    case "http_get": return ["method": "http_get", "path": path, "expectedStatus": 200, "expectedText": expected]
    case "sandbox_ticket": return ["method": "sandbox_ticket"]
    case "observed_flow":
      var flow: [String: Any] = ["method": "observed_flow", "mutates": false]
      if !block.isEmpty { flow["possibleBlock"] = block }
      return flow
    default: return nil
    }
  }

  private func save() {
    attempted = true
    guard canSave else { return }
    var change: [String: Any] = [
      "title": title.trimmingCharacters(in: .whitespacesAndNewlines),
      "description": description,
      "links": links.map(\.wire),
    ]
    if let declaration { change["liveVerification"] = declaration }
    if isCreate {
      change["action"] = "add"
      change["checked"] = false
    } else {
      change["action"] = "update"
      change["evalId"] = eval.id
    }
    Task { if await store.editEval(change) { close() } }
  }
}
