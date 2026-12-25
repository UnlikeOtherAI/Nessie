import NessieUI
import SwiftUI

/// A logo or banner: the private upload it shows and where it links.
struct SignaturePicture: Equatable {
  var attachmentID: String
  var width = "120"
  var link = ""
  var description = ""
}

/// The look of a signature, as the editor holds it before it is saved.
struct SignatureDesignDraft: Equatable {
  var layout = "stacked"
  var accent: String?
  var divider = false
  var smallPrint = ""
  var logo: SignaturePicture?
  var banner: SignaturePicture?

  init() {}

  init?(_ design: ChatValue) {
    if design.appsMissing { return nil }
    layout = design["layout"].appsText ?? "stacked"
    accent = design["accentColor"].appsText
    divider = design["divider"].yes
    smallPrint = design["smallPrint"].text
    let storedLogo = design["logo"]
    if !storedLogo.appsMissing {
      logo = SignaturePicture(
        attachmentID: storedLogo["attachmentId"].text, width: String(storedLogo["width"].count),
        link: storedLogo["link"].text)
    }
    let storedBanner = design["banner"]
    if !storedBanner.appsMissing {
      banner = SignaturePicture(
        attachmentID: storedBanner["attachmentId"].text, link: storedBanner["link"].text,
        description: storedBanner["description"].text)
    }
  }

  private func validLink(_ link: String) -> Bool {
    link.isEmpty
      || link.range(of: #"^(?i)(?:https?://|mailto:|tel:)\S+$"#, options: .regularExpression) != nil
  }

  var valid: Bool {
    if let accent,
      accent.range(of: #"^#[0-9a-fA-F]{6}$"#, options: .regularExpression) == nil {
      return false
    }
    if let logo {
      guard let width = Int(logo.width), width >= 24, width <= 300, validLink(logo.link) else {
        return false
      }
    }
    if let banner, !validLink(banner.link) { return false }
    return smallPrint.count <= 2000
  }

  var hasPicture: Bool { logo != nil || banner != nil }

  var json: [String: Any] {
    var body: [String: Any] = [
      "layout": layout, "divider": divider, "smallPrint": smallPrint, "accentColor": NSNull(),
      "logo": NSNull(), "banner": NSNull(),
    ]
    if let accent { body["accentColor"] = accent }
    if let logo {
      var value: [String: Any] = [
        "attachmentId": logo.attachmentID, "width": Int(logo.width) ?? 0, "link": NSNull(),
      ]
      if !logo.link.isEmpty { value["link"] = logo.link }
      body["logo"] = value
    }
    if let banner {
      var value: [String: Any] = [
        "attachmentId": banner.attachmentID, "description": banner.description, "link": NSNull(),
      ]
      if !banner.link.isEmpty { value["link"] = banner.link }
      body["banner"] = value
    }
    return body
  }
}

/// The four designs a signature can start from.
enum SignatureStart: String, CaseIterable {
  case simple, logoLeft, banner, compact

  var name: String {
    switch self {
    case .simple: return adminText("emailSignatures.design.simple")
    case .logoLeft: return adminText("emailSignatures.design.logoLeft")
    case .banner: return adminText("emailSignatures.design.withBanner")
    case .compact: return adminText("emailSignatures.design.compact")
    }
  }

  var sample: String {
    self == .compact ? "**{FULL_NAME}**\n{EMAIL}" : "**{FULL_NAME}**\n{POSITION}\n{EMAIL}"
  }

  func apply(to design: inout SignatureDesignDraft) {
    design.layout = self == .logoLeft ? "sideBySide" : "stacked"
    design.accent = self == .banner ? "#285d9a" : nil
    design.divider = self == .simple || self == .banner
  }
}
