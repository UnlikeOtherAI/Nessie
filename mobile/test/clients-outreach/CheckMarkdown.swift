import Foundation

// Compile with ClientsOutreachMarkdown.swift in the native iOS test host.
@main struct CheckOutreachMarkdown {
  static func main() {
    func edit(_ source: String, _ selection: String, _ input: String) -> String {
      let markdown = ReachMarkdown(source)
      let range = (markdown.rendered.string as NSString).range(of: selection)
      precondition(range.location != NSNotFound)
      let change = markdown.literalEdit(range, input: input, marker: nil)
      return markdown.source.replacingCharacters(in: change.range, with: change.text)
    }
    precondition(edit("**bold** plain", "ld pl", "") == "**bo**ain")
    precondition(edit("**bold** *plain*", "ld pl", "X") == "**bo**X*ain*")
    precondition(edit("a [label](https://example.org) end", "a lab", "Hi ") == "Hi [el](https://example.org) end")
    let literal = "**unformatted** [text](javascript:test) + {{first_name}} 🤝"
    let pasted = ReachMarkdown(edit("start", "start", literal))
    precondition(pasted.rendered.string == literal)
    precondition(!pasted.spans.contains { ["bold", "link"].contains($0.type) })
    let document = "/documents/6b6742ff-90d9-43d9-b0c3-9884295b0a67/b9a94f7a-e326-4fe2-9909-4dfc515ce9b2"
    precondition(reachLink(document)?.path == document)
    precondition(reachLink("https://example.org/path")?.host == "example.org")
    for unsafe in ["javascript:alert(1)", "//host/documents", "/documents/../secret", document + "?next=elsewhere",
      "https://reader@example.org", "nessie-document:" + document] {
      precondition(reachLink(unsafe) == nil)
    }
    print("Outreach Markdown selection, literal paste and document link checks passed")
  }
}
