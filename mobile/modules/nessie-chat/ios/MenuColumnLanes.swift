import Foundation

let menuSymbols: [String: String] = [
  "pin": "pin", "pinOff": "pin.slash",
  "channel": "number", "lock": "lock", "computer": "desktopcomputer", "code": "chevron.left.forwardslash.chevron.right",
  "plus": "plus", "document": "doc", "archive": "archivebox", "calendar": "calendar", "clock": "clock",
  "mail": "envelope", "list": "list.bullet", "bank": "building.columns", "chart": "chart.bar",
  "threads": "bubble.left.and.bubble.right", "check": "checkmark", "settings2": "slider.horizontal.3",
  "folder": "folder", "folderOpen": "folder", "folderPlus": "folder.badge.plus", "users": "person.2",
  "settings": "gearshape", "star": "star", "hash": "number", "messageSquare": "bubble.left",
  "search": "magnifyingglass", "fileText": "doc.text", "activity": "waveform.path.ecg", "bell": "bell",
  "inbox": "tray", "circleAlert": "exclamationmark.circle", "home": "house", "layers": "square.3.layers.3d",
  "credits": "creditcard", "pieChart": "chart.pie", "refresh": "arrow.clockwise", "trash": "trash",
  "team": "person.2", "contacts": "person.crop.rectangle", "dashboard": "square.grid.2x2",
  "rows": "line.3.horizontal", "fileImage": "photo", "spreadsheet": "tablecells", "fileSpreadsheet": "tablecells",
  "fileArchive": "doc.zipper", "fileAudio": "waveform", "fileCode": "chevron.left.forwardslash.chevron.right",
  "fileImport": "square.and.arrow.down", "fileVideo": "video", "file": "doc", "organisation": "building.2",
  "calendarClock": "calendar.badge.clock", "barChart": "chart.bar", "person": "person", "notifications": "bell",
  "appearance": "paintbrush", "smile": "face.smiling", "connections": "link", "security": "lock.shield",
  "shieldCheck": "checkmark.shield", "shieldAlert": "exclamationmark.shield", "book": "book", "bot": "bolt",
  "checklist": "checklist", "database": "cylinder", "phone": "phone", "message": "bubble.left",
  "sliders": "slider.horizontal.3", "automations": "arrow.triangle.branch", "apps": "square.grid.2x2",
  "aiModels": "cpu", "google": "globe", "apple": "apple.logo", "microsoft": "square.grid.2x2",
  "ellipsis": "ellipsis.circle", "more": "ellipsis.circle", "cloudUpload": "icloud.and.arrow.up",
  "upload": "square.and.arrow.up", "download": "arrow.down.circle", "pencil": "pencil", "pencilLine": "pencil",
  "penTool": "paintbrush.pointed", "copy": "doc.on.doc", "link": "link", "share": "square.and.arrow.up",
  "circleInfo": "info.circle", "circleHelp": "questionmark.circle", "arrowLeftRight": "arrow.left.arrow.right",
  "arrowRightLeft": "arrow.left.arrow.right", "arrowUpRight": "arrow.up.right", "userMinus": "person.badge.minus",
  "unassigned": "person.crop.circle.badge.xmark", "history": "clock.arrow.circlepath", "eye": "eye",
  "shapes": "square.on.circle", "sparkles": "sparkles", "accessRules": "doc.text", "agentStore": "bag",
  "announcements": "megaphone", "mailboxes": "tray.full", "savedReplies": "text.bubble", "mobilePush": "iphone",
  "pricing": "tag", "telemetry": "chart.xyaxis.line", "tools": "wrench.and.screwdriver", "zap": "bolt",
  "rocket": "paperplane", "note": "note.text", "paperclip": "paperclip", "bookmark": "bookmark",
  "filter": "line.3.horizontal.decrease.circle", "gauge": "gauge.medium",
  "arrowDown": "arrow.down", "arrowLeft": "arrow.left", "arrowRight": "arrow.right", "arrowUp": "arrow.up",
  "arrowDownAZ": "arrow.up.arrow.down", "arrowDownWideNarrow": "line.3.horizontal.decrease",
  "chevronDown": "chevron.down", "chevronLeft": "chevron.left", "chevronRight": "chevron.right", "chevronUp": "chevron.up",
  "columns": "rectangle.split.2x1", "columnsTwo": "rectangle.split.2x1", "conversations": "bubble.left.and.bubble.right",
  "debug": "ladybug", "expand": "arrow.up.left.and.arrow.down.right", "flaskConical": "testtube.2",
  "grip": "line.3.horizontal", "reorder": "line.3.horizontal", "hand": "hand.raised", "health": "waveform.path.ecg",
  "lifecycleStage": "flag", "listTree": "list.bullet.indent", "loader": "arrow.triangle.2.circlepath",
  "merge": "arrow.triangle.merge", "minus": "minus", "moon": "moon", "sun": "sun.max",
  "button": "capsule", "heading": "textformat.size", "image": "photo", "newsletter": "newspaper",
  "spacer": "arrow.up.and.down", "textBlock": "text.alignleft",
  "play": "play", "packageCheck": "shippingbox", "pointer": "cursorarrow", "redo": "arrow.uturn.forward",
  "undo": "arrow.uturn.backward", "tablet": "ipad",
  "reply": "arrowshape.turn.up.left", "ruler": "ruler", "squareCheck": "checkmark.square",
  "thumbsUp": "hand.thumbsup", "trendingUp": "chart.line.uptrend.xyaxis", "x": "xmark",
  "annoyed": "face.dashed", "ban": "nosign", "bellOff": "bell.slash", "bold": "bold",
  "box": "shippingbox", "brain": "brain", "camera": "camera", "circleCheck": "checkmark.circle",
  "circleStop": "stop.circle", "circleX": "xmark.circle", "cloud": "cloud", "frown": "face.dashed",
  "globe": "globe", "italic": "italic", "key": "key", "laugh": "face.smiling",
  "lightbulb": "lightbulb", "listOrdered": "list.number", "meh": "face.dashed", "mic": "mic",
  "micOff": "mic.slash", "phoneOff": "phone.down", "quote": "quote.opening", "server": "server.rack",
  "shoppingBasket": "basket", "smilePlus": "face.smiling", "sprout": "leaf", "squarePen": "square.and.pencil",
  "target": "target", "terminal": "terminal", "ticket": "ticket", "triangleAlert": "exclamationmark.triangle",
  "flag": "flag", "user": "person", "handshake": "hands.sparkles", "heart": "heart",
  "circle-check": "checkmark.circle", "bolt": "bolt", "seedling": "leaf", "trophy": "trophy",
  "briefcase": "briefcase", "box-archive": "archivebox", "tag": "tag",
  "face-smile": "face.smiling", "face-meh": "face.dashed", "face-grin-wink": "face.smiling",
  "face-grin-beam": "face.smiling", "face-frown": "exclamationmark.circle", "face-sad-tear": "drop",
  "face-meh-blank": "circle.dashed", "facebook-messenger": "bubble.left", "facebook": "bubble.left",
  "instagram": "camera", "whatsapp": "phone.bubble", "icloud": "icloud",
]

func menuHasLeading(_ entry: MenuEntry) -> Bool {
  if entry.glyph != nil { return true }
  if let avatar = entry.avatar, !avatar.isEmpty { return true }
  if let icon = entry.icon, menuSymbols[icon] != nil { return true }
  return entry.mark != nil || entry.tone != nil
}

/// Reserve the icon lane for sibling rows in a group that contains at least one leading icon/avatar.
func menuIconLanes(_ entries: [MenuEntry]) -> Set<String> {
  var sections: [[String]: (ids: [String], withIcon: Bool)] = [:]
  var order: [[String]] = []
  var parents: [String] = []
  var group = ""
  for entry in entries {
    if entry.kind == "header" {
      parents.removeAll()
      group = entry.id
      continue
    }
    let depth = min(12, max(0, entry.depth))
    if parents.count > depth { parents.removeSubrange(depth..<parents.count) }
    while parents.count < depth { parents.append("") }
    let key = [group] + parents
    parents.append(entry.id)
    guard entry.kind == "row" else { continue }
    var section = sections[key] ?? {
      order.append(key)
      return (ids: [], withIcon: false)
    }()
    section.ids.append(entry.id)
    if menuHasLeading(entry) { section.withIcon = true }
    sections[key] = section
  }
  var lanes = Set<String>()
  for key in order {
    if let section = sections[key], section.withIcon {
      lanes.formUnion(section.ids)
    }
  }
  return lanes
}
