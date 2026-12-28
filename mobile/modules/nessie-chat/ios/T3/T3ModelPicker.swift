import SwiftUI

/// T3's model picker. Which models there are, which are favourites and which are not comes from T3 Code on the
/// computer; its rules lay the list out and this draws it.
struct T3ModelPicker: View {
  @Environment(\.t3Look) private var look
  @Environment(\.dismiss) private var dismiss
  let model: T3SessionModel
  @State private var picker: T3Picker?
  @State private var rail: String?
  @State private var query = ""
  @State private var toggled: Set<String> = []
  @FocusState private var searching: Bool

  private struct Question: Hashable {
    let rail: String?
    let query: String
    let toggled: Set<String>
    let selection, stars, catalog: ChatValue
    let mode: String
  }

  private var question: Question {
    Question(
      rail: rail, query: query, toggled: toggled, selection: model.selection, stars: .object(model.stars),
      catalog: model.detail["catalogKey"], mode: model.runtimeMode)
  }

  var body: some View {
    Group {
      if let picker {
        GeometryReader { room in
          VStack(spacing: 0) {
            HStack(spacing: 0) {
              tabs(picker)
              Rectangle().fill(look[.foreground].opacity(0.08)).frame(width: 1)
              VStack(spacing: 0) {
                let pinned = room.size.height >= max(400, 200 + 50 * CGFloat(picker.options.rows.count))
                ScrollView {
                  LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(picker.rows) { row(_: $0) }
                    if !pinned { T3ModelOptions(options: picker.options, model: model).padding(.top, 12) }
                  }.padding(.top, 5).padding(.bottom, 12)
                }
                .id(picker.rail).scrollDismissesKeyboard(.interactively)
                if pinned { T3ModelOptions(options: picker.options, model: model) }
              }
            }
            search(picker)
          }
        }
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
      }
    }
    .padding(.top, 22)
    .background(look[.screen].ignoresSafeArea())
    .task(id: question) {
      if let answer = await model.picker(rail: rail, query: query, toggled: toggled), !Task.isCancelled {
        picker = answer
      }
    }
    .presentationDetents([.fraction(0.795), .large]).presentationDragIndicator(.visible)
    .accessibilityIdentifier("nessie.t3.models")
  }

  private func tabs(_ picker: T3Picker) -> some View {
    ScrollView {
      VStack(spacing: 4) {
        ForEach(picker.tabs, id: \.key) { tab in
          let selected = query.isEmpty && tab.key == picker.rail
          Button {
            query = ""
            rail = tab.key
          } label: {
            Group {
              if let mark = tab.mark {
                T3ProviderIcon(mark: mark, size: 24, ground: selected ? .grouped : .screen)
                  .opacity(selected ? 1 : 0.72)
              } else {
                T3Symbol("star.fill", 20).foregroundStyle(look[selected ? .foreground : .muted])
              }
            }
            .fixedSize().frame(width: 46, height: 46)
            .background(selected ? look[.grouped] : .clear, in: .rect(cornerRadius: 12))
            .contentShape(Rectangle())
          }
          .buttonStyle(.nessieFade).accessibilityLabel(tab.label)
          .accessibilityAddTraits(selected ? .isSelected : [])
        }
      }.padding(.top, 7).padding(.horizontal, 6)
    }
    .scrollIndicators(.hidden).frame(width: 58)
  }

  private func search(_ picker: T3Picker) -> some View {
    HStack(spacing: 8) {
      T3Symbol("magnifyingglass", 17, .medium).foregroundStyle(look[.foreground])
      TextField(picker.find, text: $query, prompt: Text(picker.find).foregroundStyle(look[.muted]))
        .font(.system(size: 17 * look.scale)).foregroundStyle(look[.foreground]).focused($searching)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
        .submitLabel(.search)
      if !query.isEmpty {
        Button { query = "" } label: {
          T3Symbol("xmark.circle.fill", 16).foregroundStyle(look[.muted])
            .frame(minWidth: 28, minHeight: 28)
        }.buttonStyle(.nessieFade).accessibilityLabel(L("Clear"))
      }
    }
    .padding(.horizontal, 17).frame(minHeight: 45)
    .background(look[.grouped], in: Capsule())
    // At rest it stands as far from the foot of the sheet as from its sides, below the safe area.
    .padding(.horizontal, 27).padding(.top, 14).padding(.bottom, searching ? 8 : -6)
  }

  @ViewBuilder private func row(_ row: T3Picker.Row) -> some View {
    switch row.kind {
    case "header":
      HStack(spacing: 6) {
        if let mark = row.mark { T3ProviderIcon(mark: mark, size: 15) } else {
          T3Symbol("star.fill", 13).foregroundStyle(look[.muted])
        }
        Text(row.label ?? "").t3Text(.small, .semibold, .muted).lineLimit(1)
      }
      .padding(.horizontal, 14).padding(.top, 5).padding(.bottom, 6).accessibilityAddTraits(.isHeader)
    case "model": T3ModelRow(row: row, stars: picker?.stars == true, model: model) { dismiss() }
    case "backend":
      toggle(row) {
        VStack(alignment: .leading, spacing: 1) {
          Text(row.label ?? "").t3Text(.body, .medium).lineLimit(1)
          if let detail = row.detail { Text(detail).t3Text(.small, .regular, .muted).lineLimit(1) }
        }.frame(maxWidth: .infinity, alignment: .leading)
        if let count = row.count { Text(String(count)).t3Text(.small, .regular, .muted).monospacedDigit() }
        if let open = row.open { T3Chevron(open: open, size: 12, sideways: true) }
      }
    case "older":
      toggle(row) { Text(row.label ?? "").font(.system(size: 15 * look.scale)).foregroundStyle(look[.muted]) }
    default:
      Text(row.label ?? "").t3Text(.label, .regular, .muted)
        .frame(maxWidth: .infinity, alignment: row.kind == "empty" ? .center : .leading)
        .padding(.horizontal, 14).padding(.vertical, row.kind == "empty" ? 32 : 8)
    }
  }

  private func toggle<Label: View>(_ row: T3Picker.Row, @ViewBuilder label: () -> Label) -> some View {
    Button {
      let key = row.key ?? ""
      if toggled.remove(key) == nil { toggled.insert(key) }
    } label: {
      HStack(spacing: 8, content: label)
        .padding(.horizontal, 20).frame(maxWidth: .infinity, minHeight: 46, alignment: .leading)
        .contentShape(Rectangle())
    }.buttonStyle(.nessieFade)
  }
}

private struct T3ModelRow: View {
  @Environment(\.t3Look) private var look
  let row: T3Picker.Row
  let stars: Bool
  let model: T3SessionModel
  let done: () -> Void

  var body: some View {
    let selected = row.selected == true
    HStack(spacing: 0) {
      Button {
        Task {
          await model.pick(row.key ?? "")
          done()
        }
      } label: {
        HStack(spacing: 8) {
          if let mark = row.mark {
            // The initials take no room of their own: icon and initials stand centred on the icon's place.
            T3ProviderIcon(mark: mark, size: 20, ground: selected ? .grouped : .screen).fixedSize().frame(width: 20)
          }
          VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
              Text(row.label ?? "").t3Text(.body, selected ? .semibold : .medium).lineLimit(2)
                .multilineTextAlignment(.leading)
              ForEach(row.badges ?? [], id: \.self) { badge in
                Text(badge).t3Text(.micro, .semibold, .muted).lineLimit(1)
                  .padding(.horizontal, 5.25).padding(.vertical, 1.75)
                  .background(look[.foreground].opacity(0.07), in: .rect(cornerRadius: 6)).fixedSize()
              }
            }
            if let detail = row.detail { Text(detail).t3Text(.small, .regular, .muted).lineLimit(1) }
            if let notice = row.notice { Text(notice).t3Text(.small, .regular, .warning).lineLimit(2) }
          }.frame(maxWidth: .infinity, alignment: .leading)
          if selected {
            T3Symbol("checkmark", 17, .semibold).foregroundStyle(look[.foreground])
          }
        }
        .padding(.vertical, 5.25).padding(.trailing, 7).frame(minHeight: 48).contentShape(Rectangle())
      }
      .buttonStyle(.nessieFade).disabled(row.enabled == false).opacity(row.enabled == false ? 0.45 : 1)
      .accessibilityAddTraits(selected ? .isSelected : [])
      if stars {
        let favorite = row.favorite == true
        Button { Task { await model.star(row.key ?? "") } } label: {
          T3Symbol(favorite ? "star.fill" : "star", 18)
            .foregroundStyle(look[favorite ? .foreground : .muted])
            .frame(width: 46, height: 46).contentShape(Rectangle())
        }.buttonStyle(.nessieFade).accessibilityLabel(row.star ?? "")
      }
    }
    .padding(.leading, 12).padding(.trailing, stars ? 3 : 12)
    .background(selected ? look[.grouped] : .clear, in: .rect(cornerRadius: 12))
    .padding(.horizontal, 8).padding(.bottom, 2)
  }
}

/// How hard the chosen model thinks, its context, and what it may do without asking.
private struct T3ModelOptions: View {
  @Environment(\.t3Look) private var look
  let options: T3Picker.Options
  let model: T3SessionModel

  var body: some View {
    if !options.rows.isEmpty {
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 4) {
          Text(options.title).t3Text(.small, .semibold, .muted)
          if let name = options.model { Text("· " + name).t3Text(.small, .regular, .muted).lineLimit(1) }
        }.padding(.horizontal, 6).padding(.bottom, 6)
        VStack(spacing: 0) {
          ForEach(Array(options.rows.enumerated()), id: \.element.id) { index, option in
            row(option).padding(.leading, 16).padding(.trailing, 14).frame(minHeight: 48)
              .overlay(alignment: .top) {
                if index > 0 { Rectangle().fill(look[.border]).frame(height: 0.5).padding(.leading, 16) }
              }
          }
        }.background(look[.grouped], in: .rect(cornerRadius: 16))
      }.padding(.horizontal, 10).padding(.top, 10).padding(.bottom, 2)
    }
  }

  @ViewBuilder private func row(_ option: T3Picker.Option) -> some View {
    if option.kind == "switch" {
      Toggle(isOn: Binding(
        get: { option.on == true }, set: { on in Task { await model.setOption(option.id, .flag(on)) } }
      )) { Text(option.label).t3Text(.body) }.tint(look[.primary])
    } else {
      Menu {
        ForEach(option.choices ?? []) { choice in
          Button { Task { await model.setOption(option.id, .string(choice.id)) } } label: {
            if choice.selected { Label(choice.label, systemImage: "checkmark") } else { Text(choice.label) }
            if let detail = choice.detail { Text(detail) }
          }
        }
      } label: {
        HStack(spacing: 6) {
          Text(option.label).t3Text(.body).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
          Text(option.value ?? "").font(.system(size: 15 * look.scale)).foregroundStyle(look[.muted]).lineLimit(1)
          T3Symbol("chevron.up.chevron.down", 12).foregroundStyle(look[.muted])
        }.frame(minHeight: 48).contentShape(Rectangle())
      }.accessibilityLabel(option.label).accessibilityValue(option.value ?? "")
    }
  }
}
