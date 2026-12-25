import NessieUI
import SwiftUI

/// The limits a download link for a file is made with.
struct DocsDownloadPolicyForm: View {
  let busy: Bool
  let create: ([String: Any]) -> Void

  @State private var mode = "count"
  @State private var limit = "3"
  @State private var email = ""
  @State private var until = Date().addingTimeInterval(86_400)

  private var count: Int? { Int(limit).flatMap { (1...100_000).contains($0) ? $0 : nil } }

  private var policy: [String: Any]? {
    let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
    switch mode {
    case "everyone": return ["mode": mode]
    case "until":
      return until > Date() ? ["mode": mode, "expiresAt": until.formatted(.iso8601)] : nil
    case "email":
      guard let count, docsLooksLikeAddress(address) else { return nil }
      return ["mode": mode, "email": address, "limit": count]
    default:
      return count.map { ["mode": mode, "limit": $0] }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(docsText("download.access")) {
        NessieSelect(docsText("download.access"), selection: $mode, options: ["count", "until", "email", "everyone"]
          .map { NessieOption($0, docsText("download.mode." + $0)) })
      }
      if mode == "email" {
        NessieFormField(docsText("download.address")) {
          NessieTextField(docsText("download.address"), text: $email)
            .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
        }
      }
      if mode == "email" || mode == "count" {
        NessieFormField(docsText("download.maximum")) {
          NessieTextField(docsText("download.maximum"), text: $limit).keyboardType(.numberPad)
        }
      }
      if mode == "until" {
        NessieDateField(docsText("download.deadline"), selection: $until, mode: .dateTime)
      }
      if mode == "email" { Text(docsText("download.hour")).nessieText(.footnote, .inkMuted) }
      NessieButton(docsText("download.create"), variant: .primary, fullWidth: true, isLoading: busy) {
        if let policy { create(policy) }
      }
      .disabled(policy == nil)
    }
    .nessiePageMargin()
  }
}

/// Enough of an address's shape to offer the button; the server judges the rest.
func docsLooksLikeAddress(_ value: String) -> Bool {
  let parts = value.split(separator: "@", omittingEmptySubsequences: false)
  return parts.count == 2 && !parts[0].isEmpty && parts[1].contains(".") && !value.contains(" ")
}

/// Sends a download link to somebody. A link made for one address goes only there.
struct DocsLinkEmail: View {
  let link: ChatValue
  let busy: Bool
  let send: (String) -> Void

  @State private var email = ""

  private var fixed: String { link["download"]["mode"].text == "email" ? link["download"]["email"].text : "" }
  private var target: String {
    fixed.isEmpty ? email.trimmingCharacters(in: .whitespacesAndNewlines) : fixed
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(docsText("download.address")) {
        if fixed.isEmpty {
          NessieTextField(docsText("download.address"), text: $email)
            .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
        } else {
          Text(fixed).nessieText(.body, .ink)
        }
      }
      NessieButton(docsText("download.send"), icon: .mail, fullWidth: true, isLoading: busy) { send(target) }
        .disabled(target.isEmpty)
    }
    .nessiePageMargin()
  }
}
