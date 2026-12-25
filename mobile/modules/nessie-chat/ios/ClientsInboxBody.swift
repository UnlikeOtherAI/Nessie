import SwiftUI

/// The web's `comms-email-body` rules: whether a stored body is HTML, and the words in it.
enum CommsEmailBody {
  private static let tags = "!doctype|html|head|body|style|table|tbody|thead|tfoot|tr|td|th|div"
  private static let content = "p|br|span|a|img|ul|ol|li|h[1-6]|blockquote|hr|center|font|section|article|header|footer"

  static func isHTML(_ body: String) -> Bool {
    body.contains("text/x-nessie-email")
      || matches(body, "<(?:\(tags)|\(content))\\b[^>]*>")
      || matches(body, "(?:^|\\s)<(?:\(tags))\\b\\s+[a-z-]+\\s*=")
  }

  /// A picture that would be fetched from somewhere else, which waits until the person asks.
  static func hasRemoteImages(_ body: String) -> Bool {
    body.contains("data-blocked-src=") || matches(body, "<img\\b[^>]*\\bsrc\\s*=\\s*[\"']?\\s*(?:https?:)?//")
  }

  static func plain(_ body: String) -> String {
    guard isHTML(body) else { return body }
    var text = body
    for (pattern, replacement) in [
      ("<(style|head|script)\\b[^>]*>[\\s\\S]*?(?:</\\1>|$)", " "), ("<!--[\\s\\S]*?(?:-->|$)", ""),
      ("<\\s*br\\s*/?\\s*>", "\n"), ("<\\s*/\\s*(?:p|div|tr|li|h[1-6]|blockquote)\\s*>", "\n"),
      ("<\\s*/\\s*(?:td|th)\\s*>", " "), ("<[^>]*>?", " ")
    ] {
      text = text.replacingOccurrences(of: pattern, with: replacement, options: [.regularExpression, .caseInsensitive])
    }
    for (entity, value) in [("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"),
      ("&apos;", "'"), ("&hellip;", "…"), ("&ndash;", "–"), ("&mdash;", "—"), ("&rsquo;", "’"), ("&lsquo;", "‘"),
      ("&rdquo;", "”"), ("&ldquo;", "“"), ("&amp;", "&")] {
      text = text.replacingOccurrences(of: entity, with: value, options: .caseInsensitive)
    }
    for (pattern, replacement) in [("[ \\t]{2,}", " "), ("[ \\t]*\\n[ \\t]*", "\n"), ("\\n{3,}", "\n\n")] {
      text = text.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
    }
    return text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func matches(_ body: String, _ pattern: String) -> Bool {
    body.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
  }
}

/// One HTML email body, drawn natively. Remote pictures stay blocked until the person loads them.
struct ClientsInboxEmailBody: View {
  let identity: String
  let html: String
  var alwaysLoad = false
  @State private var loaded = ""

  var body: some View {
    let key = identity + ":" + html
    let load = alwaysLoad || loaded == key
    VStack(alignment: .leading, spacing: 6) {
      if !load && CommsEmailBody.hasRemoteImages(html) {
        Text(mailText("mail.remoteImagesBlocked")).font(.caption)
        Button(mailText("mail.loadImages")) { loaded = key }.buttonStyle(.borderless)
      }
      ClientsNativeHTMLView(html: html, remoteImages: load)
    }
  }
}

/// What a person reads for a customer the server could not name (`provider-names.ts`).
func inboxCustomerName(_ label: String, provider: String) -> String {
  let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
  if !name.isEmpty { return name }
  if ["web", "facebook", "instagram"].contains(provider) { return inboxText("providers.customer." + provider) }
  return inboxText("queue.unknownCustomer")
}

func inboxLanguageName(_ tag: String) -> String {
  if tag == "und" { return inboxText("translation.unknownLanguage") }
  return Locale.current.localizedString(forIdentifier: tag) ?? tag
}
