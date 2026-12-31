import Foundation

enum MailAddressParser {
  private static let emailPattern = try? NSRegularExpression(
    pattern: "^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
      + "(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$",
    options: [.caseInsensitive]
  )

  static func isValidEmail(_ value: String) -> Bool {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (3...320).contains(trimmed.count),
          trimmed.rangeOfCharacter(from: .newlines) == nil,
          let emailPattern else { return false }
    let range = NSRange(location: 0, length: (trimmed as NSString).length)
    return emailPattern.firstMatch(in: trimmed, range: range) != nil
  }

  static func parse(_ raw: String?) -> (name: String, email: String?) {
    guard let raw else { return ("", nil) }
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return ("", nil) }
    if let open = trimmed.lastIndex(of: "<"), let close = trimmed.lastIndex(of: ">"), open < close {
      let email = String(trimmed[trimmed.index(after: open)..<close]).trimmingCharacters(in: .whitespacesAndNewlines)
      let name = String(trimmed[..<open])
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
      return (name.isEmpty ? email : name, email.isEmpty ? nil : email.lowercased())
    }
    if trimmed.contains("@") && !trimmed.contains(" ") {
      return (trimmed, trimmed.lowercased())
    }
    return (trimmed, nil)
  }

  static func domain(_ address: String?) -> String? {
    guard let address, let at = address.lastIndex(of: "@") else { return nil }
    return address[address.index(after: at)...].trimmingCharacters(in: .whitespaces).lowercased()
  }

  /// Where anyone can have an address: a mailbox there has no colleagues to tell from strangers.
  private static let consumerDomains: Set<String> = [
    "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com",
    "mac.com", "yahoo.com", "ymail.com", "proton.me", "protonmail.com", "aol.com", "gmx.com", "fastmail.com"
  ]

  /// Whether a message came from outside the organisation the mailbox belongs to.
  static func isExternal(_ message: MailMessageItem, mailbox: String?) -> Bool {
    guard let own = domain(mailbox), !consumerDomains.contains(own), !message.providerSent,
      let sender = domain(message.senderEmail) else { return false }
    return sender != own
  }
}

enum MailRecipients {
  struct Reply {
    var to: [String]
    var cc: [String]
    var count: Int { to.count + cc.count }
  }

  /// The entries of an address header. A comma inside a quoted name does not separate two of them.
  static func entries(_ header: String) -> [String] {
    var entries = [""]
    var quoted = false
    var escaped = false
    for letter in header {
      if letter == "\"", !escaped { quoted.toggle() }
      if letter == ",", !quoted { entries.append("") } else { entries[entries.count - 1].append(letter) }
      escaped = letter == "\\" && !escaped
    }
    return entries.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
  }

  /// Who a reply goes to: everyone `Reply-To` names, else the sender. A `Reply-To` that names only this mailbox asks
  /// for nothing. A person answering their own message writes to its recipients again.
  static func reply(to message: MailMessageItem, own: String, all: Bool) -> Reply {
    let own = own.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    var seen: Set<String> = [own]
    func unique(_ values: [String]) -> [String] {
      values.compactMap { raw in
        guard let email = MailAddressParser.parse(raw).email, MailAddressParser.isValidEmail(email),
          seen.insert(email).inserted else { return nil }
        return email
      }
    }
    func namesOthers(_ values: [String]) -> Bool { values.contains { MailAddressParser.parse($0).email != own } }
    let asked = entries(message.replyTo ?? "")
    let answered = namesOthers(asked) ? asked : [message.fromRaw ?? ""]
    let people = unique(answered)
    if !all { return Reply(to: namesOthers(answered) ? people : Array(unique(message.to).prefix(1)), cc: []) }
    let to = people + unique(message.to)
    return Reply(to: to, cc: unique(message.cc))
  }
}
