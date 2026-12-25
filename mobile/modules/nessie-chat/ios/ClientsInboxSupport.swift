import SwiftUI

/// Who wrote to Nessie Support, beside their conversation in our Inbox
/// (docs/standards/nessie-support.md): a Nessie customer, so an internal contact, with the team and
/// company they wrote from and what came with the report. Mirrors NessieSupportReporterFacts.tsx;
/// their email is the address listed under it, so it is not repeated.
struct ClientsSupportFacts: View {
  let reporter: ChatValue

  private var sentWith: String {
    [reporter["provenance"]["agentName"].text.isEmpty ? nil :
        inboxFormat("nessieSupport.agent", ["agent": reporter["provenance"]["agentName"].text]),
     reporter["provenance"]["appVersion"].text.isEmpty ? nil :
        inboxFormat("nessieSupport.build", ["build": reporter["provenance"]["appVersion"].text])]
      .compactMap { $0 }.joined(separator: " · ")
  }

  private var device: String? {
    let userAgent = reporter["provenance"]["device"].text
    return userAgent.isEmpty ? nil : ClientsSupportDevice.name(userAgent)
  }

  private var rows: [(String, String)] {
    [("nessieSupport.team", reporter["teamName"].text),
     ("nessieSupport.company", reporter["organizationName"].text),
     ("nessieSupport.sentWith", sentWith),
     ("nessieSupport.device", device ?? ""),
    ].filter { !$0.1.isEmpty }.map { (inboxText($0.0), $0.1) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 8) {
        Text(inboxText("nessieSupport.title")).font(.caption.weight(.semibold))
          .foregroundStyle(.secondary).textCase(.uppercase)
        Text(inboxText("nessieSupport.internal")).font(.caption)
          .padding(.horizontal, 8).padding(.vertical, 2)
          .overlay(Capsule().stroke(.secondary.opacity(0.4)))
      }
      ForEach(rows, id: \.0) { label, value in
        LabeledContent(label, value: value)
      }
    }
    .padding(.top, 6)
    .accessibilityElement(children: .contain)
  }
}

/// The web's describeSessionDevice for the one fact the reporter card needs: a user agent
/// reads as "Chrome on Windows PC". The browser's own words stay available on the web for a bug hunt.
enum ClientsSupportDevice {
  static func name(_ userAgent: String) -> String {
    browserName(userAgent) + " on " + deviceName(userAgent)
  }

  private static func browserName(_ userAgent: String) -> String {
    if userAgent.range(of: #"Edg(?:A|iOS)?\/"#, options: .regularExpression) != nil { return "Microsoft Edge" }
    if userAgent.contains("SamsungBrowser/") { return "Samsung Internet" }
    if userAgent.range(of: #"(?:OPR|Opera)\/"#, options: .regularExpression) != nil { return "Opera" }
    if userAgent.range(of: #"(?:FxiOS|Firefox)\/"#, options: .regularExpression) != nil { return "Firefox" }
    if userAgent.range(of: #"(?:CriOS|Chrome)\/"#, options: .regularExpression) != nil { return "Chrome" }
    if userAgent.range(of: #"Version\/[^ ]+.*Safari\/"#, options: .regularExpression) != nil { return "Safari" }
    return "Web browser"
  }

  private static func deviceName(_ userAgent: String) -> String {
    if userAgent.contains("iPad") { return "iPad" }
    if userAgent.contains("iPhone") { return "iPhone" }
    if userAgent.contains("Android") {
      return userAgent.contains("Mobile") ? "Android phone" : "Android tablet"
    }
    if userAgent.contains("Macintosh") || userAgent.contains("Mac OS X") { return "Mac" }
    if userAgent.contains("Windows") { return "Windows PC" }
    if userAgent.contains("Linux") { return "Linux computer" }
    return "Unknown device"
  }
}
