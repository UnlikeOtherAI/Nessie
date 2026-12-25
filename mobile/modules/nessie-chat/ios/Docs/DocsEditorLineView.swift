import NessieUI
import SwiftUI

/// Which menu of line kinds is open: what a line becomes, or what is added below it.
struct DocsKindChoice: Equatable {
  var path: [Int]
  var turning: Bool
}

/// One row of the editor. The chosen row is a text field; the others read as the document does.
struct DocsEditorLineView: View {
  @ObservedObject var session: DocsEditorSession
  let line: DocsEditorLine
  let isQuiet: Bool
  @Binding var selected: [Int]?
  @Binding var kinds: DocsKindChoice?
  @Binding var selection: NSRange
  @Binding var linking: DocsLinkPlace?
  @Binding var inserting: DocsInsertion?
  @FocusState private var typing: Bool

  var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s8) {
      mark
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        if let caption { Text(caption).nessieText(.caption, .inkMuted) }
        content
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      // A picture or a table cannot be chosen by writing in it, so its menu always stands there.
      if !isQuiet || selected == line.path || !line.isText { NessieMoreButton(sections: sections) }
    }
    .padding(.leading, CGFloat(max(line.depth - 1, 0)) * NessieSpace.s16)
  }

  private var caption: String? {
    if let row = line.row, let column = line.column {
      return docsText("line.cell", ["row": String(row), "column": String(column)])
    }
    if case .table = line.block { return docsText("style.table") }
    return line.quoted ? docsText("line.quoted") : nil
  }

  @ViewBuilder private var mark: some View {
    switch line.marker {
    case .plain: EmptyView()
    case .bullet: Text("•").nessieText(.body, .inkMuted)
    case .number(let number): Text("\(number).").nessieText(.body, .inkMuted).monospacedDigit()
    case .task(let checked):
      NessieIconButton(checked ? .checkboxOn : .checkboxOff, label: line.text) {
        session.edit { $0.docsCheck(line.path) }
      }
    }
  }

  @ViewBuilder private var content: some View {
    if let runs, selected == line.path {
      DocsLineEditor(
        session: session, line: line, items: runs, selected: $selected, selection: $selection, linking: $linking,
        inserting: $inserting)
    } else if line.isText, selected == line.path {
      NessieTextArea(
        docsText("field.editor"),
        text: Binding(
          get: { line.text },
          set: { value in session.edit { $0.docsType(line.path, value) } }),
        minLines: 1, maxLines: 12
      )
      .focused($typing)
      .onAppear { typing = true }
    } else if line.isText {
      Button {
        selection = NSRange(location: line.text.utf16.count, length: 0)
        selected = line.path
      } label: {
        preview.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
      }
      .buttonStyle(.nessieFade)
    } else if case .table = line.block {
      EmptyView()
    } else {
      DocsBlockView(block: line.block, api: session.api)
    }
  }

  @ViewBuilder private var preview: some View {
    if line.text.isEmpty {
      Text(docsText("line.empty")).nessieText(.body, .inkMuted)
    } else {
      DocsBlockView(block: line.block, api: session.api).allowsHitTesting(false)
    }
  }

  private var runs: [DocsInline]? {
    switch line.block {
    case .paragraph(let items), .heading(_, let items): return items
    default: return nil
    }
  }

  private var sections: [[NessieMenuItem]] {
    var groups: [[NessieMenuItem]] = []
    var kind: [NessieMenuItem] = []
    if line.isText {
      kind.append(NessieMenuItem(docsText("line.turnInto"), icon: .textFormat) {
        kinds = DocsKindChoice(path: line.path, turning: true)
      })
    }
    kind.append(NessieMenuItem(docsText("line.addBelow"), icon: .plus) {
      kinds = DocsKindChoice(path: line.path, turning: false)
    })
    kind.append(NessieMenuItem(docsText("line.addPicture"), icon: .image) { inserting = .picture(line.path) })
    groups.append(kind)
    groups.append(places)
    if session.blocks.docsCell(line.path) != nil { groups.append(table) }
    groups.append([NessieMenuItem(docsText("action.delete"), icon: .trash, destructive: true) {
      selected = nil
      session.edit { $0.docsDelete(line.path) }
    }])
    return groups
  }

  private var places: [NessieMenuItem] {
    var items = [
      NessieMenuItem(docsText("line.moveUp"), icon: .arrowUp) {
        selected = session.edit { $0.docsMove(line.path, by: -1) }
      },
      NessieMenuItem(docsText("line.moveDown"), icon: .arrowDown) {
        selected = session.edit { $0.docsMove(line.path, by: 1) }
      },
    ]
    if session.blocks.docsItemPlace(line.path) != nil {
      items.append(NessieMenuItem(docsText("line.indent"), icon: .arrowRight) {
        selected = session.edit { $0.docsIndent(line.path) }
      })
      items.append(NessieMenuItem(docsText("line.outdent"), icon: .arrowLeft) {
        selected = session.edit { $0.docsOutdent(line.path) }
      })
    }
    return items
  }

  private var table: [NessieMenuItem] {
    let changes: [(DocsTableChange, NessieIconName)] = [
      (.addRow, .rows), (.addColumn, .columns), (.removeRow, .minus), (.removeColumn, .minusCircle),
    ]
    return changes.map { change, icon in
      NessieMenuItem(docsText("line." + change.rawValue), icon: icon) {
        selected = session.edit { $0.docsTable(line.path, change) }
      }
    }
  }
}
