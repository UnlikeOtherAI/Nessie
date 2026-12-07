import SwiftUI

struct NewsletterStyle: View {
  let style: ChatValue
  let catalogue: ChatValue
  let changed: (ChatValue) -> Void
  var body: some View {
    DisclosureGroup(newsletterText("builder.style.title")) {
      ForEach(["fontFamily","headingFontFamily"], id: \.self) { key in
        let fonts = catalogue["fonts"].items.map { ($0.text,$0.text) }
        NewsletterChoices(title: key == "fontFamily" ? "builder.style.font" : "builder.style.headingFont", value: style[key].text,
          options: key == "fontFamily" ? fonts : [("",newsletterText("builder.style.sameFont"))] + fonts) {
            if $0.isEmpty, case .object(var attrs) = style { attrs.removeValue(forKey: key); changed(.object(attrs)) }
            else { changed(style.changing(key, to: .string($0))) }
          }
      }
      ForEach(["accentColor","backgroundColor","cardColor","textColor"], id: \.self) { key in
        NewsletterColor(title: "builder.style." + key, value: style[key].text) { changed(style.changing(key, to: .string($0))) }
      }
      NewsletterChoices(title: "builder.style.buttonShape", value: style["buttonShape"].text.isEmpty ? "rounded" : style["buttonShape"].text,
        options: catalogue["choices"]["buttonShape"].items.map { ($0.text,newsletterText("builder.choices.buttonShape." + $0.text)) }) {
          changed(style.changing("buttonShape", to: .string($0)))
        }
    }
  }
}

struct NewsletterColor: View {
  let title: String
  let value: String
  let changed: (String) -> Void
  var body: some View {
    let rgb = Int(value.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0
    let color = Color(red: Double((rgb >> 16) & 255)/255, green: Double((rgb >> 8) & 255)/255, blue: Double(rgb & 255)/255)
    ColorPicker(newsletterText(title), selection: Binding(get: { color }, set: { next in
      var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
      if UIColor(next).getRed(&red, green: &green, blue: &blue, alpha: &alpha) {
        changed(String(format:"#%02X%02X%02X", Int(round(red*255)), Int(round(green*255)), Int(round(blue*255))))
      }
    }), supportsOpacity: false)
  }
}
