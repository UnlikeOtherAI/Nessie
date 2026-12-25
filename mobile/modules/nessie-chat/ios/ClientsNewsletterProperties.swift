import NessieUI
import SwiftUI

/// The pictures a block can name: the team's own, once its folder has been read.
struct NewsletterPictureChoices {
  let api: ChatAPI
  /// The settings' `picturesFolder` record; null until the team names one.
  let folder: ChatValue
  let pictures: [ChatValue]
  let loaded: Bool
  /// Reads the pictures again, after one was added.
  let refresh: @MainActor () async -> Void
}

struct NewsletterProperties: View {
  let props: ChatValue
  let fields: [ChatValue]
  let catalogue: ChatValue
  let assets: NewsletterPictureChoices
  let accent: String
  let changed: (ChatValue) -> Void
  var body: some View {
    ForEach(fields, id: \.self) { field in
      let key = field["key"].text
      let title = "builder.fields." + field["label"].text
      let current = props[key]
      switch field["kind"].text {
      case "choice": choice(field, key: key, title: title, current: current)
      case "yesno":
        Toggle(newsletterText(title), isOn: Binding(get: { current.yes }, set: {
          changed(props.changing(key, to: .flag($0)))
        }))
      case "colour": colour(field, key: key, title: title, current: current)
      case "number":
        Stepper(value: Binding(get: { current.count }, set: { changed(props.changing(key, to: .number(Double($0)))) }),
          in: field["min"].count...max(field["min"].count, field["max"].count)) {
            LabeledContent(newsletterText(title), value: current.count.formatted())
          }
      case "list": list(field, key: key, title: title, values: current.items)
      case "pair":
        AnyView(NewsletterProperties(props: current == .null ? .object([:]) : current, fields: field["item"].items,
          catalogue: catalogue, assets: assets, accent: accent) { changed(props.changing(key, to: $0)) })
      case "picture":
        NewsletterPictureField(props: props, catalogue: catalogue, assets: assets, changed: changed)
      case "richtext":
        NewsletterRichText(html: Binding(get: { current.text }, set: {
          changed(props.changing(key, to: .string($0)))
        }))
      default:
        TextField(newsletterText(title), text: Binding(get: { current.text }, set: {
          let limit = field["max"].count
          changed(props.changing(key, to: .string(limit > 0 ? String($0.prefix(limit)) : $0)))
        }), axis: .vertical)
      }
    }
  }

  private func word(_ list: String, _ value: ChatValue) -> String {
    if value.text.isEmpty { return value.count.formatted() }
    return list == "network" ? value.text.capitalized : newsletterText("builder.choices." + list + "." + value.text)
  }

  private func choice(_ field: ChatValue, key: String, title: String, current: ChatValue) -> some View {
    let list = field["list"].text
    let selected = current == .null ? field["fallback"] : current
    return Picker(newsletterText(title), selection: Binding(get: { selected }, set: { next in
      if next == .null, case .object(var values) = props {
        values.removeValue(forKey: key)
        changed(.object(values))
        return
      }
      var new = props.changing(key, to: next)
      if key == "layout", case .array = props["left"] {
        let shown: [String]
        switch next.text {
        case "quarters": shown = ["left", "middle", "middleRight", "right"]
        case "thirds": shown = ["left", "middle", "right"]
        default: shown = ["left", "right"]
        }
        var keeper = "left"
        for side in ["middle", "middleRight"] {
          if shown.contains(side) { keeper = side } else {
            new = new.changing(keeper, to: .array(new[keeper].items + new[side].items)).changing(side, to: .array([]))
          }
        }
      }
      changed(new)
    })) {
      if field["optional"].yes && field["fallback"] == .null {
        Text(newsletterText("builder.choices.automatic")).tag(ChatValue.null)
      }
      ForEach(catalogue["choices"][list].items, id: \.self) { value in Text(word(list, value)).tag(value) }
    }
  }

  @ViewBuilder
  private func colour(_ field: ChatValue, key: String, title: String, current: ChatValue) -> some View {
    if field["automatic"].yes && current.text.isEmpty {
      LabeledContent(newsletterText(title), value: newsletterText("builder.colour.automatic"))
      Button(newsletterText("builder.colour.choose")) {
        changed(props.changing(key, to: .string(accent.isEmpty ? "#4f46e5" : accent)))
      }
    } else {
      NewsletterColor(title: title, value: current.text) { changed(props.changing(key, to: .string($0))) }
      if field["automatic"].yes {
        Button(newsletterText("builder.colour.useAutomatic")) {
          if case .object(var values) = props {
            values.removeValue(forKey: key)
            changed(.object(values))
          }
        }
      }
    }
  }

  /// A row of a list names itself by its summary setting, or its place.
  private func itemTitle(_ field: ChatValue, _ item: ChatValue, _ index: Int) -> String {
    let name = field["summary"].text
    let value = item[name].text.trimmingCharacters(in: .whitespacesAndNewlines)
    if value.isEmpty { return newsletterText("builder.fields.item", ["index":String(index + 1)]) }
    if let setting = field["item"].items.first(where: { $0["key"].text == name }), setting["kind"].text == "choice" {
      return word(setting["list"].text, item[name])
    }
    return value
  }

  private func list(_ field: ChatValue, key: String, title: String, values: [ChatValue]) -> some View {
    DisclosureGroup(newsletterText(title)) {
      ForEach(values.indices, id: \.self) { index in
        DisclosureGroup(itemTitle(field, values[index], index)) {
          AnyView(NewsletterProperties(props: values[index], fields: field["item"].items, catalogue: catalogue,
            assets: assets, accent: accent) { value in
              var next = values
              next[index] = value
              changed(props.changing(key, to: .array(next)))
            })
          ForEach([-1, 1], id: \.self) { step in
            Button(newsletterText(step < 0 ? "builder.moveUp" : "builder.moveDown")) {
              var next = values
              next.swapAt(index, index + step)
              changed(props.changing(key, to: .array(next)))
            }.disabled(!values.indices.contains(index + step))
          }
          Button(newsletterText("builder.actions.remove"), role: .destructive) {
            var next = values
            next.remove(at: index)
            changed(props.changing(key, to: .array(next)))
          }
        }
      }
      Button(newsletterText("builder.fields.item", ["index":String(values.count + 1)])) {
        changed(props.changing(key, to: .array(values + [fresh(field["item"].items)])))
      }.disabled(values.count >= field["max"].count)
    }
  }

  private func fresh(_ settings: [ChatValue]) -> ChatValue {
    var item: [String:ChatValue] = [:]
    for child in settings {
      let kind = child["kind"].text
      if kind == "picture" { item["pictureId"] = .null } else {
        let fallback = catalogue["choices"][child["list"].text].items.first ?? .null
        item[child["key"].text] = kind == "choice" ? fallback : kind == "yesno" ? .flag(false) : .string("")
      }
    }
    return .object(item)
  }
}

/// A block's picture, told by its name: the team's file, or the trade and place of one of Nessie's.
private struct NewsletterPictureField: View {
  let props: ChatValue
  let catalogue: ChatValue
  let assets: NewsletterPictureChoices
  let changed: (ChatValue) -> Void
  private var chosen: String {
    let id = props["pictureId"].text
    if !id.isEmpty { return assets.pictures.first { $0.id == id }?.label ?? "" }
    let stock = props["stockId"].text.split(separator: "/", maxSplits: 1).map(String.init)
    guard stock.count == 2 else { return "" }
    return newsletterText("builder.pictures.stockPicture", [
      "industry":newsletterText("builder.pictures.industries." + stock[0]),
      "slot":newsletterText("builder.pictures.slots." + stock[1]),
    ])
  }
  private var empty: Bool { props["pictureId"].text.isEmpty && props["stockId"].text.isEmpty }
  private var gone: Bool { !props["pictureId"].text.isEmpty && assets.loaded && chosen.isEmpty }
  @State private var choosing = false
  var body: some View {
    LabeledContent(newsletterText("builder.fields.picture"),
      value: empty ? newsletterText("builder.pictures.none") : chosen)
    if gone { Text(newsletterText("builder.pictures.gone")).font(.caption).foregroundStyle(.red) }
    Button(newsletterText(empty ? "builder.settings.choosePicture" : "builder.settings.changePicture")) {
      choosing = true
    }
    .nessieSheet(newsletterText("builder.pictures.title"), isPresented: $choosing, size: .large) {
      NewsletterPictureChooser(
        assets: assets, catalogue: catalogue, pictureID: props["pictureId"].text,
        stockID: props["stockId"].text
      ) { id, isStock in
        set(id, stock: isStock)
        choosing = false
      }
    }
    if !empty { Button(newsletterText("builder.pictures.none")) { set("", stock: false) } }
  }
  private func set(_ id: String, stock: Bool) {
    guard case .object(var data) = props else { return }
    data["pictureId"] = id.isEmpty || stock ? .null : .string(id)
    data["stockId"] = stock ? .string(id) : nil
    changed(.object(data))
  }
}

func newsletterSlotName(_ slot: String) -> String {
  let parts = slot.split(separator: "-")
  return newsletterText("designs.brand.places." + (parts.first.map(String.init) ?? slot),
    ["number":parts.last.map(String.init) ?? ""])
}
