import NessieUI
import SwiftUI

/// One emailed-code challenge a person answers before a change to a computer. Codes live only in the screen.
struct AdminComputerChallenge: Equatable {
  var id = ""
  var twoFactorRequired = false
  var expiresAt = ""
  var code = ""
  var factor = ""

  var started: Bool { !id.isEmpty }
  var expired: Bool {
    guard let date = DevTime.date(expiresAt) else { return false }
    return date <= Date()
  }

  var complete: Bool {
    let digits = { (value: String) in value.count == 6 && value.allSatisfy(\.isNumber) }
    return started && digits(code) && (!twoFactorRequired || digits(factor))
  }

  var verification: [String: Any] {
    var value: [String: Any] = ["challengeId": id, "code": code]
    if twoFactorRequired { value["twoFactorCode"] = factor }
    return value
  }

  init() {}

  init(_ reply: ChatValue) {
    id = reply["challengeId"].text
    twoFactorRequired = reply["twoFactorRequired"].yes
    expiresAt = reply["expiresAt"].text
  }
}

/// The fields of an emailed code, its authenticator code and sending another.
struct AdminComputerCodeFields: View {
  @Binding var challenge: AdminComputerChallenge
  let resend: () -> Void

  var body: some View {
    AdminComputerNote(adminText("executors.review.sentCode"))
    field(adminText("executors.review.emailCode"), $challenge.code)
    if challenge.twoFactorRequired {
      field(adminText("executors.review.authenticatorCode"), $challenge.factor)
    }
    AdminComputerButton(title: adminText("executors.review.resend"), variant: .plain, action: resend)
  }

  private func field(_ label: String, _ value: Binding<String>) -> some View {
    NessieFormField(label) {
      NessieTextField(
        label, text: Binding(get: { value.wrappedValue }, set: { value.wrappedValue = String($0.prefix(6)) }),
        isSecure: true
      )
      .keyboardType(.numberPad)
    }
    .nessiePageMargin()
  }
}
