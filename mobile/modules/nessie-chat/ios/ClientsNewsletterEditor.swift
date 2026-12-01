import SwiftUI
import UniformTypeIdentifiers
import ImageIO

@MainActor
struct NewsletterEditor: View {
  @ObservedObject var store: NewsletterStore
  @State private var document: ChatValue = .null
  @State private var saved: ChatValue = .null
  @State private var revision = 0
  @State private var catalogue: ChatValue = .null
  @State private var history: [ChatValue] = []
  @State private var future: [ChatValue] = []
  @State private var preview = ""
  @State private var showPreview = false
  @State private var template = ""
  @State private var confirmingReload = false
  @State private var subject = ""
  @State private var previewText = ""
  @State private var savedSubject = ""
  @State private var savedPreviewText = ""
  @State private var debounce: Task<Void,Never>?
  @State private var writer: Task<Void,Error>?
  @State private var saveProblem: String?
  @State private var pickingFile = false
  @State private var choosingStart = false
  @State private var leaving = false
  private var dirty: Bool { document != saved || subject != savedSubject || previewText != savedPreviewText }
  private var locked: Bool { store.item["status"].text != "draft" || store.location.query("preview") == "1" }
  var body: some View {
    Group {
      if locked {
        emailPreview
      } else {
        List {
          Section {
            Button(newsletterText("actions.preview")) { store.perform { if await render() { showPreview = true } } }
            HStack {
              Button(newsletterText("builder.undo")) {
                guard let old = history.popLast() else { return }
                future.append(document); document = old
              }.disabled(history.isEmpty)
              Spacer()
              Button(newsletterText("builder.redo")) {
                guard let next = future.popLast() else { return }
                history.append(document); document = next
              }.disabled(future.isEmpty)
            }.buttonStyle(.borderless)
          }
          if document != .null {
            if document["content"].items.isEmpty {
              Button(newsletterText("new.startFrom")) { choosingStart = true }
            }
            NewsletterDesigner(store: store, document: Binding(get: { document }, set: change), subject: $subject, previewText: $previewText)
            TextField(newsletterText("setup.subjectLine"), text: $subject)
            TextField(newsletterText("setup.previewText"), text: $previewText)
            NewsletterStyle(style: document["root"]["props"], catalogue: catalogue) {
              change(document.changing("root", to: document["root"].changing("props", to: $0)))
            }
            NewsletterBlocks(blocks: document["content"].items, catalogue: catalogue, level: .root,
              pictures: store.records["pictures"]?.items ?? [], changed: { change(document.changing("content", to: .array($0))) })
            if store.records["settings"]?["picturesFolder"] != .null {
              Button(newsletterText("builder.pictures.upload")) { pickingFile = true }
            } else {
              Button(newsletterText("settings.pictures.choose")) { store.open("/comms/newsletter?tab=settings") }
            }
          }
          Button(newsletterText("native.save")) { write(done: false) }.disabled(!dirty)
          if let saveProblem { Text(saveProblem).foregroundStyle(.red) }
          Button(newsletterText("builder.done")) { write(done: true) }
          DisclosureGroup(newsletterText("builder.saveTemplate")) {
            TextField(newsletterText("template.name"), text: $template)
            Button(newsletterText("template.save")) {
              store.perform {
                try await store.api.get(newsletterAPI + "/templates", "POST", ["name":template, "content":document.newsletterJSON])
                template = ""
                store.notice = newsletterText("settings.saved")
              }
            }.disabled(template.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || template.count > 120)
          }
          Button(newsletterText("builder.reload")) { confirmingReload = true }.disabled(writer != nil)
        }
      }
    }
    .task {
      load()
      if locked { _ = await render() }
    }
    .onChange(of: document) { _, _ in scheduleSave() }
    .onChange(of: subject) { _, _ in scheduleSave() }
    .onChange(of: previewText) { _, _ in scheduleSave() }
    .fileImporter(isPresented: $pickingFile, allowedContentTypes: [.png,.jpeg,.gif,.webP]) { result in
      store.perform {
        let url = try result.get()
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let info = try url.resourceValues(forKeys: [.fileSizeKey,.isRegularFileKey,.contentTypeKey])
        guard info.isRegularFile == true, let size = info.fileSize, size > 0, size <= 25 * 1024 * 1024,
              let type = info.contentType, [.png,.jpeg,.gif,.webP].contains(type),
              let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache:false] as CFDictionary),
              let actual = CGImageSourceGetType(source), (actual as String) == type.identifier,
              let mime = type.preferredMIMEType, let folder = store.records["settings"]?["picturesFolder"],
              UUID(uuidString: folder["pageId"].text) != nil, UUID(uuidString: folder["spaceId"].text) != nil else {
          throw ChatFailure(message: newsletterText("native.pictureLimit"))
        }
        let path = "/api/knowledge-base/spaces/" + folder["spaceId"].text + "/files?parentPageId=" + folder["pageId"].text
        _ = try await store.api.upload(Data(contentsOf: url, options: .mappedIfSafe), name: url.lastPathComponent, mime: mime, path: path)
        await store.refresh()
      }
    }
    .sheet(isPresented: $showPreview) {
      NavigationStack {
        emailPreview.navigationTitle(newsletterText("preview.title"))
          .toolbar { Button(newsletterText("builder.done")) { showPreview = false } }
      }
    }
    .sheet(isPresented: $choosingStart) {
      NewsletterExistingStart(store: store) { content, meta in
        change(content)
        if subject.isEmpty { subject = meta["subject"] ?? "" }
        if previewText.isEmpty { previewText = meta["previewText"] ?? "" }
        choosingStart = false
      }
    }
    .navigationBarBackButtonHidden(dirty && !locked)
    .toolbar {
      if dirty && !locked {
        ToolbarItem(placement: .topBarLeading) { Button(newsletterText("builder.back")) { leaving = true } }
      }
    }
    .confirmationDialog(newsletterText("native.unsaved"), isPresented: $leaving, titleVisibility: .visible) {
      Button(newsletterText("native.save")) { write(done: true) }
      Button(newsletterText("native.discard"), role: .destructive) {
        debounce?.cancel()
        store.openItem(store.item.id)
      }.disabled(writer != nil)
    }
    .confirmationDialog(newsletterText("builder.reload"), isPresented: $confirmingReload, titleVisibility: .visible) {
      Button(newsletterText("builder.reload"), role: .destructive) {
        debounce?.cancel()
        store.perform {
          if let writer { _ = try? await writer.value }
          await store.refresh()
          if store.error == nil { load() }
        }
      }
    }
  }
  @Environment(\.horizontalSizeClass) private var sizeClass
  @State private var phonePreview: Bool?
  private var emailPreview: some View {
    let phone = phonePreview ?? (sizeClass != .regular)
    let width: CGFloat = phone ? 360 : 640
    return VStack(alignment: .leading) {
      Picker(newsletterText("preview.widthLabel"), selection: Binding(get: { phone }, set: { phonePreview = $0 })) {
        Text(newsletterText("preview.width.phone")).tag(true)
        Text(newsletterText("preview.width.desktop")).tag(false)
      }.pickerStyle(.segmented)
      LabeledContent(newsletterText("preview.from"), value: store.item["fromName"].text + " " + store.item["sender"]["address"].text)
      Text(subject).font(.headline)
      if !previewText.isEmpty { Text(previewText).font(.subheadline) }
      GeometryReader { geometry in
        ScrollView(.horizontal) {
          ClientsOfflinePreview(html: preview).frame(width:width,height:geometry.size.height)
            .frame(minWidth:geometry.size.width)
        }
      }
    }.padding(.horizontal)
  }

  private func load() {
    document = store.item["content"]
    saved = document
    subject = store.item["subject"].text
    previewText = store.item["previewText"].text
    savedSubject = subject
    savedPreviewText = previewText
    saveProblem = nil
    revision = store.item["contentRevision"].count
    history = []
    future = []
    do { catalogue = try ClientsOfflineRenderer.value("catalogue") }
    catch { store.error = error.localizedDescription }
  }
  private func change(_ next: ChatValue) {
    guard document != next else { return }
    history = Array(history.suffix(19)) + [document]
    future = []
    document = next
  }
  private func write(done: Bool) {
    debounce?.cancel()
    store.perform {
      try await flush()
      if done { store.openItem(store.item.id) } else { store.notice = newsletterText("settings.saved") }
    }
  }
  private func scheduleSave() {
    debounce?.cancel()
    guard !locked, dirty, saveProblem == nil else { return }
    debounce = Task { @MainActor in
      do { try await Task.sleep(for:.milliseconds(800)) } catch { return }
      try? await flush()
    }
  }
  /// Once a write is dispatched, finish it and advance its base revision before
  /// starting another. Cancelling an in-flight HTTP write could lose its receipt.
  private func flush() async throws {
    if let writer { return try await writer.value }
    let task = Task { @MainActor in
      defer { writer = nil }
      do {
        while dirty && store.api.isActive {
          let snapshot = document
          let title = subject
          let intro = previewText
          if saved != snapshot {
            let response = try await store.api.get(store.base + "/content","PUT",
              ["baseRevision":revision,"content":snapshot.newsletterJSON])
            revision = response["contentRevision"].count
            saved = snapshot
          }
          var patch: [String:Any] = [:]
          if title != savedSubject { patch["subject"] = title }
          if intro != savedPreviewText { patch["previewText"] = intro }
          if !patch.isEmpty {
            let row = try await store.api.get(store.base,"PATCH",patch)
            savedSubject = row["subject"].text
            savedPreviewText = row["previewText"].text
            if subject == title { subject = savedSubject }
            if previewText == intro { previewText = savedPreviewText }
          }
        }
        saveProblem = nil
      } catch { saveProblem = error.localizedDescription; throw error }
    }
    writer = task
    try await task.value
  }
  private func render() async -> Bool {
    let item = store.item
    let sent = item["sendContext"]
    let settings = store.records["settings"] ?? .null
    let team = store.api.teams.first { $0.id == store.api.teamID }
    var context: [String: Any] = ["language":sent == .null ? newsletterText("native.languageCode") : sent["language"].text,
      "subject":subject, "previewText":previewText,
      "logoUrl":NSNull(), "teamName":sent == .null ? team?.label ?? "" : sent["teamName"].text,
      "postalAddress":sent == .null ? settings["postalAddress"].text : sent["postalAddress"].text]
    do {
      let images = try await NewsletterPictures.preview(document: document, api: store.api,
        pages: store.records["pictures"]?.items ?? [], sent: sent)
      try Task.checkCancellation()
      for (key, value) in images { context[key] = value }
      let html = try ClientsOfflineRenderer.call("email", [document.newsletterJSON,context]).toString() ?? ""
      preview = try await NewsletterPreviewAssets.embed(in:html, style:document["root"]["props"], origin:store.api.adminOrigin)
      return true
    } catch { if !Task.isCancelled { store.error = error.localizedDescription }; return false }
  }
}

private struct NewsletterStyle: View {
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

private struct NewsletterColor: View {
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

enum NewsletterBlockLevel { case root, section, column, card }
struct NewsletterBlocks: View {
  let blocks: [ChatValue]
  let catalogue: ChatValue
  let level: NewsletterBlockLevel
  let pictures: [ChatValue]
  let changed: ([ChatValue]) -> Void
  @State private var error = ""
  private var kinds: [String] {
    guard case .object(let types) = catalogue["settings"] else { return [] }
    return types.keys.filter { type in
      level == .root || (level == .section && type == "Columns")
        || (level != .card && type == "Card") || !["Card","Columns","Section"].contains(type)
    }.sorted()
  }
  private func title(_ type: String) -> String {
    newsletterText("builder.blocks." + (type == "Picture" ? "image" : type.lowercased()) + ".name")
  }
  var body: some View {
    ForEach(Array(blocks.enumerated()), id: \.element.newsletterBlockID) { index, block in
      let type = block["type"].text
      let props = block["props"]
      DisclosureGroup(title(type)) {
        NewsletterProperties(props: props, fields: catalogue["settings"][type].items, catalogue: catalogue, pictures: pictures) {
          var next = blocks; next[index] = block.changing("props", to: $0); changed(next)
        }
        ForEach(childSlots(block), id: \.self) { slot in
          if type == "Columns" { Text(newsletterText("builder.fields.item", ["index":String((childSlots(block).firstIndex(of: slot) ?? 0) + 1)])) }
          AnyView(NewsletterBlocks(blocks: props[slot].items, catalogue: catalogue, level: type == "Columns" ? .column : type == "Card" ? .card : .section,
            pictures: pictures) { children in
              var next = blocks
              next[index] = block.changing("props", to: props.changing(slot, to: .array(children)))
              changed(next)
            })
        }
        Menu(newsletterText("actions.more")) {
          ForEach([-1,1], id: \.self) { step in
            Button(newsletterText(step < 0 ? "builder.moveUp" : "builder.moveDown")) {
              var next = blocks; next.swapAt(index,index + step); changed(next)
            }.disabled(!blocks.indices.contains(index + step))
          }
          Button(newsletterText("builder.actions.duplicate")) {
            var next = blocks; next.insert(copy(block), at: index + 1); changed(next)
          }
          Button(newsletterText("builder.actions.remove"), role: .destructive) {
            var next = blocks; next.remove(at: index); changed(next)
          }
        }
      }
    }
    Menu(newsletterText("builder.addBlock")) {
      ForEach(kinds, id: \.self) { type in
        Button(title(type)) {
          do {
            let fresh = try ClientsOfflineRenderer.value("newNewsletterBlock", [type,newsletterWords()])
            changed(blocks + [fresh])
          } catch { self.error = error.localizedDescription }
        }
      }
    }
    if !error.isEmpty { Text(error).foregroundStyle(.red) }
  }
  private func childSlots(_ block: ChatValue) -> [String] {
    switch block["type"].text {
    case "Section","Card": return ["blocks"]
    case "Columns":
      let layout = block["props"]["layout"].text
      return layout == "quarters" ? ["left","middle","middleRight","right"] : layout == "thirds" ? ["left","middle","right"] : ["left","right"]
    default: return []
    }
  }
  private func copy(_ block: ChatValue) -> ChatValue {
    var props = block["props"].changing("id", to: .string(block["type"].text + "-" + UUID().uuidString))
    for key in ["blocks","left","middle","middleRight","right"] {
      if case .array(let children) = props[key] { props = props.changing(key, to: .array(children.map(copy))) }
    }
    return block.changing("props", to: props)
  }
}

func newsletterWords() -> [String:String] {
  var words: [String:String] = [:]
  for key in ["answer","button","caption","heading","label","month","name","question","role","text"] {
    words[key] = newsletterText("builder.placeholders." + key)
  }
  words["itemHeading"] = newsletterText("layouts.copy.itemHeading")
  words["itemCaption"] = newsletterText("layouts.copy.caption")
  return words
}

private extension ChatValue {
  var newsletterBlockID: String { self["props"]["id"].text }
}

private struct NewsletterProperties: View {
  let props: ChatValue
  let fields: [ChatValue]
  let catalogue: ChatValue
  let pictures: [ChatValue]
  let changed: (ChatValue) -> Void
  var body: some View {
    ForEach(fields, id: \.self) { field in
      let key = field["key"].text
      let title = "builder.fields." + field["label"].text
      let current = props[key]
      switch field["kind"].text {
      case "choice":
        let list = field["list"].text
        let options = catalogue["choices"][list].items
        let selected = current == .null ? field["fallback"] : current
        Picker(newsletterText(title), selection: Binding(get: { selected }, set: { next in
          if next == .null, case .object(var fields) = props {
            fields.removeValue(forKey:key)
            changed(.object(fields))
            return
          }
          var new = props.changing(key, to: next)
          if key == "layout", case .array = props["left"] {
            let shown = next.text == "quarters" ? ["left","middle","middleRight","right"] : next.text == "thirds" ? ["left","middle","right"] : ["left","right"]
            var keeper = "left"
            for side in ["middle","middleRight"] {
              if shown.contains(side) { keeper = side }
              else { new = new.changing(keeper,to:.array(new[keeper].items + new[side].items)).changing(side,to:.array([])) }
            }
          }
          changed(new)
        })) {
          if field["optional"].yes && field["fallback"] == .null {
            Text(newsletterText("builder.choices.automatic")).tag(ChatValue.null)
          }
          ForEach(options, id: \.self) { value in
            Text(value.text.isEmpty ? value.count.formatted() : list == "network" ? value.text.capitalized
              : newsletterText("builder.choices." + list + "." + value.text)).tag(value)
          }
        }
      case "yesno":
        Toggle(newsletterText(title), isOn: Binding(get: { current.yes }, set: { changed(props.changing(key,to:.flag($0))) }))
      case "colour":
        NewsletterColor(title: title, value: current.text) { changed(props.changing(key,to:.string($0))) }
        if field["automatic"].yes && current != .null {
          Button(newsletterText("builder.choices.automatic")) {
            if case .object(var fields) = props { fields.removeValue(forKey:key); changed(.object(fields)) }
          }
        }
      case "number":
        Stepper(value: Binding(get: { current.count }, set: { changed(props.changing(key,to:.number(Double($0)))) }),
                in: field["min"].count...max(field["min"].count,field["max"].count)) {
          LabeledContent(newsletterText(title), value: current.count.formatted())
        }
      case "list":
        let values = current.items
        DisclosureGroup(newsletterText(title)) {
          ForEach(values.indices, id: \.self) { index in
            AnyView(NewsletterProperties(props: values[index], fields: field["item"].items, catalogue: catalogue, pictures: pictures) { value in
              var next = values; next[index] = value; changed(props.changing(key,to:.array(next)))
            })
            Button(newsletterText("builder.actions.remove"), role: .destructive) {
              var next = values; next.remove(at: index); changed(props.changing(key,to:.array(next)))
            }
          }
          Button(newsletterText("builder.fields.item", ["index":String(values.count + 1)])) {
            var fresh: [String:ChatValue] = [:]
            for child in field["item"].items {
              let kind = child["kind"].text
              if kind == "picture" { fresh["pictureId"] = .null }
              else {
                let fallback = catalogue["choices"][child["list"].text].items.first ?? .null
                fresh[child["key"].text] = kind == "choice" ? fallback : kind == "yesno" ? .flag(false) : .string("")
              }
            }
            changed(props.changing(key,to:.array(values + [.object(fresh)])))
          }.disabled(values.count >= field["max"].count)
        }
      case "pair":
        AnyView(NewsletterProperties(props: current == .null ? .object([:]) : current, fields: field["item"].items,
          catalogue: catalogue, pictures: pictures) { changed(props.changing(key,to:$0)) })
      case "picture":
        Menu(newsletterText("builder.settings.choosePicture")) {
          ForEach(pictures, id: \.id) { picture in Button(picture.label) { setPicture(picture.id, stock: false) } }
          ForEach(catalogue["industries"].items, id: \.self) { industry in
            Menu(newsletterText("designs.industries." + industry.text)) {
              ForEach(catalogue["slots"].items, id: \.self) { slot in
                Button(newsletterSlotName(slot.text)) { setPicture(industry.text + "/" + slot.text, stock: true) }
              }
            }
          }
          Button(newsletterText("builder.actions.remove")) { setPicture("", stock: false) }
        }
      case "richtext":
        NewsletterRichText(html: Binding(get: { current.text }, set: { changed(props.changing(key,to:.string($0))) }))
      default:
        TextField(newsletterText(title), text: Binding(get: { current.text }, set: {
          let limit = field["max"].count
          changed(props.changing(key,to:.string(limit > 0 ? String($0.prefix(limit)) : $0)))
        }), axis: .vertical)
      }
    }
  }
  private func setPicture(_ id: String, stock: Bool) {
    guard case .object(var data) = props else { return }
    data["pictureId"] = id.isEmpty || stock ? .null : .string(id)
    data["stockId"] = stock ? .string(id) : nil
    changed(.object(data))
  }
}

func newsletterSlotName(_ slot: String) -> String {
  let parts = slot.split(separator: "-")
  return newsletterText("designs.brand.places." + (parts.first.map(String.init) ?? slot), ["number":parts.last.map(String.init) ?? ""])
}
