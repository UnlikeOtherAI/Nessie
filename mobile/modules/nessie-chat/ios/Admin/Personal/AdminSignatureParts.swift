import NessieUI
import SwiftUI

let adminSignaturePath = "/api/v1/comms/email-signature"

/// Whether a signature template says or shows anything at all.
func adminSignatureConfigured(_ template: ChatValue) -> Bool {
  let body = template["bodyMarkdown"].text.trimmingCharacters(in: .whitespacesAndNewlines)
  let design = template["design"]
  let smallPrint = design["smallPrint"].text.trimmingCharacters(in: .whitespacesAndNewlines)
  return !body.isEmpty || !smallPrint.isEmpty || design["logo"] != .null || design["banner"] != .null
}

private func adminSignatureMarkdown(_ text: String) -> AttributedString {
  let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
  return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
}

/// The template's own words as they read, with its small print.
struct AdminSignaturePreview: View {
  let template: ChatValue

  var body: some View {
    let smallPrint = template["design"]["smallPrint"].text
    NessieCard {
      Text(adminSignatureMarkdown(template["bodyMarkdown"].text)).nessieText(.body, .ink)
      if !smallPrint.isEmpty { Text(smallPrint).nessieText(.footnote, .inkMuted) }
    }
    .nessiePageMargin()
  }
}

/// The details a signature asks of one person.
struct AdminSignatureDetails: View {
  let session: AdminSession
  let userID: String
  let fields: [ChatValue]
  @StateObject var runner = AdminPersonalRunner()
  @State var answers: [String: String] = [:]
  @State var saved = false

  private var path: String { adminSignaturePath + "/values/" + adminSegment(userID) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      AdminPersonalLoad(
        key: "signature-values-\(userID)-\(runner.version)",
        failure: adminText("emailSignatures.details.loadError"),
        load: { try await session.get(path) }
      ) { data in
        form(data["values"])
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  private func form(_ stored: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      ForEach(fields, id: \.id) { field in
        NessieFormField(field["label"].text) {
          NessieTextField(field["label"].text, text: answer(field["key"].text, stored))
        }
        .nessiePageMargin()
      }
      NessieButtonRow {
        NessieButton(
          adminText("emailSignatures.details.save"), variant: .primary, isLoading: runner.isBusy
        ) { save(stored) }
      }
      .nessiePageMargin()
      if saved { AdminPersonalHint(text: adminText("emailSignatures.details.saved")) }
    }
  }

  private func answer(_ key: String, _ stored: ChatValue) -> Binding<String> {
    Binding(get: { answers[key] ?? stored[key].text }, set: {
      answers[key] = $0
      saved = false
    })
  }

  private func save(_ stored: ChatValue) {
    var next: [String: String] = [:]
    for field in fields {
      let key = field["key"].text
      let value = (answers[key] ?? stored[key].text).trimmingCharacters(in: .whitespacesAndNewlines)
      if !value.isEmpty { next[key] = value }
    }
    runner.run(failure: adminText("emailSignatures.details.saveError")) {
      _ = try await session.put(path, ["values": next])
      saved = true
    }
  }
}
