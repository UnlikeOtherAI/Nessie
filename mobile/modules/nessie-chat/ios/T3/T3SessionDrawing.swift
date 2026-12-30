import Foundation

/// One line of a session, as T3's own rules work it out (`packages/t3-feed/src/rows.ts`). `kind` says which.
struct T3Row: Decodable, Hashable, Identifiable, Sendable {
  let id, kind: String
  var text, at, label, title, summary, badge, problem, above, note, thread, icon, tone, status: String?
  var driver, elapsed, machine, run, group, item, since, agents, thought, expandedLabel: String?
  var grouped, done, open, failed, live, opens, scheduled, notification, retry: Bool?
  var files, loads: [String]?
  var from: [T3Mark]?
  var to: T3Mark?
  /// What a list holds, the box it scrolls in, and whether more work follows under it at once.
  var rows: [T3Row]?
  var box: String?
  var joined: Bool?
  /// The files `text` names.
  var paths: T3FileChips?
}

/// The words on the session's own controls, in T3's translations.
struct T3Labels: Decodable, Hashable, Sendable {
  let agentList, ask, copied, copy, end, less, more, quiet, share, speak, stop, thread: String
}

struct T3Drawing: Decodable, Hashable, Sendable {
  let rows, agentRows: [T3Row]
  let threadLinks: [String]
  let button: T3Mark
  let labels: T3Labels
  var workingSince, agents: String?
}

/// What an opened tool call shows under itself. `prose` is Markdown, the rest is code.
struct T3WorkDetail: Decodable, Hashable, Sendable {
  struct Argument: Decodable, Hashable, Sendable { let key, text: String }
  var prose, command, output: String?
  var args: [Argument]?
  var exit: Int?
  var paths: T3FileChips?
}

/// A minute of "Working for 1m 12s", one text a second.
struct T3Clock: Decodable, Hashable, Sendable {
  let from: Int
  let says: [String]
}

/// The model picker as T3 lays it out: its tabs, the rows of the open tab and the model's options.
struct T3Picker: Decodable, Hashable, Sendable {
  struct Tab: Decodable, Hashable, Sendable { let key, label: String; var mark: T3Mark? }
  struct Row: Decodable, Hashable, Identifiable, Sendable {
    let id, kind: String
    var key, label, star, detail, notice: String?
    var selected, favorite, enabled, open: Bool?
    var count: Int?
    var badges: [String]?
    var mark: T3Mark?
  }
  struct Choice: Decodable, Hashable, Identifiable, Sendable {
    let id, label: String
    var detail: String?
    let selected: Bool
  }
  struct Option: Decodable, Hashable, Identifiable, Sendable {
    let id, kind, label: String
    var on: Bool?
    var value: String?
    var choices: [Choice]?
  }
  struct Options: Decodable, Hashable, Sendable {
    let title: String
    var model: String?
    let rows: [Option]
  }
  let button: T3Mark
  let rail: String
  let tabs: [Tab]
  let rows: [Row]
  let options: Options
  let find: String
  let stars: Bool
}

/// What the composer has chosen. `save` means the session takes it at once, without waiting for a message.
struct T3Choice: Decodable, Sendable {
  let selection: ChatValue
  let runtimeMode: String
  let save: Bool
}

struct T3FavoriteChange: Decodable, Sendable {
  let provider, model: String
  let favorite: Bool
  var body: [String: Any] { ["provider": provider, "model": model, "favorite": favorite] }
}

/// One line of the tree of a session's files. Only a folder whose contents are known has an `open`.
struct T3FileLine: Decodable, Hashable, Identifiable, Sendable {
  let id, name: String
  let depth: Int
  var icon: String?
  var open, ignored: Bool?
}

/// A file the session changed. Only an opened one brings its lines; `more` offers those that are left.
struct T3ChangedFile: Decodable, Hashable, Identifiable, Sendable {
  struct Line: Decodable, Hashable, Sendable {
    let kind, text: String
    var at: Int?
  }
  let id, name, folder, icon: String
  let added, removed: Int
  var lines: [Line]?
  var more: String?
}
