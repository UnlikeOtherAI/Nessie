import Foundation

/// Runs the shared ANSI fixtures against the production DevTerminal parser.
/// Compiled by run.mjs with swiftc: DevTerminal.swift plus this file, fixtures path as argv[1].
let path = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "fixtures.json"
let data = try Data(contentsOf: URL(fileURLWithPath: path))
guard let cases = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
  fatalError("fixtures must be a list of cases")
}

func color(_ name: Any?) -> DevTerminalColor? {
  guard let raw = name as? String else { return nil }
  return DevTerminalColor(rawValue: raw)
}

func run(_ value: Any?) -> DevTerminalRun {
  guard let dict = value as? [String: Any] else { return DevTerminalRun() }
  return DevTerminalRun(
    text: dict["text"] as? String ?? "",
    bold: dict["bold"] as? Bool ?? false,
    underline: dict["underline"] as? Bool ?? false,
    italic: dict["italic"] as? Bool ?? false,
    fg: color(dict["fg"]),
    bg: color(dict["bg"]))
}

var failures = 0
for test in cases {
  guard let name = test["name"] as? String, let ansi = test["ansi"] as? String,
    let expected = test["lines"] as? [[[String: Any]]] else {
    print("malformed case"); failures += 1; continue
  }
  let wanted = expected.map { line in DevTerminalLine(runs: line.map(run)) }
  let actual = DevTerminal.render(ansi)
  if actual != wanted {
    failures += 1
    print("FAIL: \(name)")
    print("  wanted \(wanted.map { $0.runs.map { "\($0.text)[b:\($0.bold) u:\($0.underline) i:\($0.italic) fg:\($0.fg?.rawValue ?? "-") bg:\($0.bg?.rawValue ?? "-")]" } })")
    print("  actual \(actual.map { $0.runs.map { "\($0.text)[b:\($0.bold) u:\($0.underline) i:\($0.italic) fg:\($0.fg?.rawValue ?? "-") bg:\($0.bg?.rawValue ?? "-")]" } })")
  }
}

if failures > 0 {
  print("\(failures) fixture case(s) failed")
  exit(1)
}
print("\(cases.count) terminal fixtures rendered exactly")
