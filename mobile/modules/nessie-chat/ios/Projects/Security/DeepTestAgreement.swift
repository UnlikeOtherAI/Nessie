import NessieUI
import OSLog
import SwiftUI

/// The organisation's agreement in full, and at its end the signature. Anybody may read it; somebody whose
/// identity is verified may sign it.
struct DeepTestAgreement: View {
  @ObservedObject var writer: ProjectWriter
  let access: ChatValue
  let document: ChatValue
  let verifyFirst: () -> Void

  @State private var role = ""
  @State private var authority = false
  @State private var scope = false
  @State private var failed = false

  private var organisation: String { access["organisation"].text }
  private var ready: Bool {
    role.trimmingCharacters(in: .whitespacesAndNewlines).count > 1 && authority && scope
  }

  var body: some View {
    let agreement = access["agreement"]
    let signed = agreement["state"].text == "signed"
    NessieSection {
      NessieListRow(
        organisation,
        subtitle: deepText("agreement.version", [
          "version": document["version"].text, "date": deepDate(document["revisedAt"].text)
        ]),
        accessory: .pill(
          deepText(signed ? "agreement.stateSigned" : "agreement.stateUnsigned"),
          tone: signed ? .success : .neutral))
    }
    Text(deepText("agreement.description", ["organisation": organisation]) + " " + deepText("agreement.readsOnly"))
      .nessieText(.footnote, .inkMuted).nessiePageMargin()
    if document["draft"].yes {
      NessieNotice(deepText("agreement.draft"), tone: .warning).nessiePageMargin()
    }
    ForEach(Array(document["sections"].items.enumerated()), id: \.offset) { index, section in
      NessieCard {
        NessieCardHeader(String(index + 1) + ". " + section["title"].text)
        VStack(alignment: .leading, spacing: NessieSpace.s12) {
          ForEach(Array(section["paragraphs"].items.enumerated()), id: \.offset) { _, paragraph in
            Text(verbatim: paragraph.text).nessieText(.body, .ink)
          }
        }
      }
      .nessiePageMargin()
    }
    signature(agreement)
  }

  @ViewBuilder private func signature(_ agreement: ChatValue) -> some View {
    let identity = access["identity"]
    if agreement["state"].text == "signed" {
      NessieNotice(
        deepText("agreement.signed", [
          "by": agreement["by"].text, "role": agreement["role"].text, "date": deepDate(agreement["at"].text),
          "organisation": organisation
        ]), tone: .success)
        .nessiePageMargin()
    } else if identity["state"].text != "verified" {
      NessieNotice(deepText("agreement.verifyFirst.text"), tone: .info) {
        NessieButton(deepText("agreement.verifyFirst.action"), variant: .primary, size: .compact, action: verifyFirst)
      }
      .nessiePageMargin()
    } else {
      sign(identity)
    }
  }

  @ViewBuilder private func sign(_ identity: ChatValue) -> some View {
    let named = ["organisation": organisation]
    NessieSectionHeader(deepText("agreement.sign.title", named))
    Text(deepText("agreement.sign.as", [
      "name": identity["name"].text, "date": deepDate(identity["at"].text)
    ]).replacingOccurrences(of: "<strong>", with: "").replacingOccurrences(of: "</strong>", with: ""))
      .nessieText(.footnote, .inkMuted).nessiePageMargin()
    NessieFormField(
      deepText("agreement.sign.role", named), isRequired: true, help: deepText("agreement.sign.roleHelp")
    ) {
      NessieTextField(deepText("agreement.sign.role", named), text: $role)
        .textContentType(.jobTitle)
    }
    .nessiePageMargin()
    NessieSection {
      NessieChoiceRow(deepText("agreement.sign.authority", named), kind: .multiple, isSelected: authority) {
        authority.toggle()
      }
      NessieChoiceRow(deepText("agreement.sign.scope", named), kind: .multiple, isSelected: scope) {
        scope.toggle()
      }
    }
    if failed { NessieNotice(deepText("agreement.sign.failed"), tone: .danger).nessiePageMargin() }
    NessieButton(
      deepText("agreement.sign.action", named), variant: .primary, fullWidth: true, isLoading: writer.busy
    ) { Task { await signNow() } }
      .disabled(!ready)
      .nessiePageMargin()
    Text(deepText(ready ? "agreement.sign.records" : "agreement.sign.missing", [
      "version": document["version"].text
    ])).nessieText(.caption, .inkSubtle).nessiePageMargin()
  }

  private func signNow() async {
    let done = await writer.change("deepTest.agreement.sign.failed") {
      _ = try await writer.api.get(deepTestRoot + "/agreement/sign", "POST", [
        "role": role.trimmingCharacters(in: .whitespacesAndNewlines), "version": document["version"].text
      ])
    }
    failed = !done
  }
}

/// Hands the agreement to the person who can sign for the organisation.
struct DeepTestAskToSign: View {
  @ObservedObject var writer: ProjectWriter
  let organisation: String
  let close: () -> Void

  @State private var people: [ChatValue]?
  @State private var chosen = ""
  @State private var failed = false
  @State private var unread = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(deepText("ask.text", ["organisation": organisation])).nessieText(.footnote, .inkMuted).nessiePageMargin()
      if unread {
        NessieNotice(projectsText("common.forms.actionFailed"), tone: .danger).nessiePageMargin()
      }
      if let people {
        NessieFormField(deepText("ask.person")) {
          NessieSelect(
            deepText("ask.search"), selection: $chosen,
            options: [NessieOption("", deepText("ask.search"))]
              + people.map { NessieOption($0.id, $0["displayName"].text) })
        }
        .nessiePageMargin()
      }
      Text(deepText("ask.next")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      if failed { NessieNotice(deepText("ask.failed"), tone: .danger).nessiePageMargin() }
      NessieButton(deepText("ask.action"), variant: .primary, fullWidth: true, isLoading: writer.busy) {
        Task {
          let done = await writer.change("deepTest.ask.failed") {
            _ = try await writer.api.get(deepTestRoot + "/agreement/ask", "POST", ["userId": chosen])
          }
          if done { close() } else { failed = true }
        }
      }
      .disabled(chosen.isEmpty)
      .nessiePageMargin()
    }
    .task {
      do {
        people = try await deepColleagues(writer.api)
      } catch {
        ProjectWriter.log.notice("People were not read: \(error.localizedDescription, privacy: .public)")
        unread = true
      }
    }
  }
}
