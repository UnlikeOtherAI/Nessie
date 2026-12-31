import Foundation

// What the rules read of a message. The app's own has the rest of an email.
struct MailMessageItem {
  var fromRaw: String?
  var replyTo: String?
  var to: [String] = []
  var cc: [String] = []
  var providerSent = false
  var senderEmail: String?
}

func expectEqual(_ got: [String], _ wanted: [String], _ what: String) {
  guard got == wanted else {
    print("\(what): got \(got), wanted \(wanted)")
    exit(1)
  }
}

let own = "me@example.com"
func answered(_ replyTo: String?, from: String = "Ada <Ada@example.com>", all: Bool = false) -> [String] {
  let message = MailMessageItem(fromRaw: from, replyTo: replyTo, to: ["Me <me@example.com>", "c@example.com"])
  return MailRecipients.reply(to: message, own: own, all: all).to
}

expectEqual(answered(nil), ["ada@example.com"], "The sender")
expectEqual(answered(nil, all: true), ["ada@example.com", "c@example.com"], "Everyone, and never oneself")
expectEqual(answered(nil, from: own), ["c@example.com"], "One's own message goes to its recipient again")
expectEqual(
  answered("\"Desk, Help\" <Desk@example.com>, second@example.com"), ["desk@example.com", "second@example.com"],
  "Every address the email asks replies at")
expectEqual(answered("desk@example.com, \(own)", all: true), ["desk@example.com", "c@example.com"], "Without oneself")
expectEqual(answered("Me <ME@example.com>"), ["ada@example.com"], "Naming only this mailbox asks for nothing")
expectEqual(answered("undisclosed-recipients:;"), [], "An unreadable one is never guessed around")
print("Mail replies: 7 checks pass")
