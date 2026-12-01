import SwiftUI
import WebKit

/// A formatted paragraph is edited in a local contenteditable surface. Only the
/// email contract's markup crosses back into the document; clipboard HTML,
/// styles, embedded objects and event handlers never enter the canvas.
struct NewsletterRichText: View {
  @Binding var html: String
  @State private var command = NewsletterFormatCommand()
  @State private var address = ""
  @State private var addingLink = false
  private let tools = [
    ("bold","bold","bold"), ("italic","italic","italic"), ("underline","underline","underline"),
    ("strike","strikeThrough","strikethrough"), ("quote","formatBlock","text.quote"),
    ("bulletList","insertUnorderedList","list.bullet"), ("numberedList","insertOrderedList","list.number"),
    ("alignLeft","justifyLeft","text.alignleft"), ("alignCenter","justifyCenter","text.aligncenter"),
    ("alignRight","justifyRight","text.alignright"),
  ]
  var body: some View {
    VStack(alignment: .leading) {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack {
          ForEach(tools, id: \.0) { label, cmd, icon in
            Button { command = NewsletterFormatCommand(name: cmd, argument: cmd == "formatBlock" ? "blockquote" : "") } label: {
              Image(systemName: icon).frame(width: 36, height: 44)
            }.accessibilityLabel(newsletterText("builder.richText." + label))
          }
          Button { addingLink = true } label: { Image(systemName:"link").frame(width:36,height:44) }
            .accessibilityLabel(newsletterText("builder.richText.link"))
          Button { command = NewsletterFormatCommand(name:"unlink") } label: { Image(systemName:"link.badge.minus").frame(width:36,height:44) }
            .accessibilityLabel(newsletterText("builder.richText.linkRemove"))
        }.buttonStyle(.borderless)
      }
      NewsletterEditableParagraph(html: $html, command: command).frame(minHeight: 136)
    }
    .alert(newsletterText("builder.richText.linkAddress"), isPresented: $addingLink) {
      TextField(newsletterText("builder.richText.linkPlaceholder"), text: $address).textInputAutocapitalization(.never)
      Button(newsletterText("actions.cancel"), role:.cancel) {}
      Button(newsletterText("builder.richText.linkApply")) {
        command = NewsletterFormatCommand(name:"createLink", argument:address)
        address = ""
      }.disabled(!["https","http","mailto","tel"].contains(URL(string:address)?.scheme?.lowercased() ?? ""))
    }
  }
}

private struct NewsletterFormatCommand {
  var id = UUID()
  var name = ""
  var argument = ""
}

private struct NewsletterEditableParagraph: UIViewRepresentable {
  @Binding var html: String
  let command: NewsletterFormatCommand
  private static let scripts = """
    const editor = document.querySelector('main');
    const allowed = new Set(['P','BR','STRONG','EM','U','S','A','UL','OL','LI','BLOCKQUOTE']);
    function clean(node) {
      if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent);
      const tag = ({DIV:'P', B:'STRONG', I:'EM', STRIKE:'S'})[node.tagName] || node.tagName;
      if (['SCRIPT','STYLE','IFRAME','OBJECT','SVG','IMG'].includes(tag)) return document.createDocumentFragment();
      const out = allowed.has(tag) ? document.createElement(tag) : document.createDocumentFragment();
      const href = node.getAttribute?.('href');
      if (tag === 'A' && /^(https?:\\/\\/|mailto:|tel:)\\S+$/i.test(href || '')) out.setAttribute('href', href);
      if (tag === 'P' && ['left','center','right'].includes(node.style?.textAlign)) out.style.textAlign = node.style.textAlign;
      for (const child of node.childNodes) out.append(clean(child));
      return out;
    }
    function changed() {
      const root = document.createElement('div');
      for (const child of editor.childNodes) root.append(clean(child));
      webkit.messageHandlers.html.postMessage(root.innerHTML);
    }
    editor.addEventListener('input', changed);
    editor.addEventListener('paste', e => {
      e.preventDefault();
      document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    });
    globalThis.setValue = html => {
      const template = document.createElement('template');
      template.innerHTML = html;
      editor.replaceChildren(...Array.from(template.content.childNodes, clean));
    };
    globalThis.format = (cmd,arg) => {
      editor.focus();
      document.execCommand(cmd, false, arg);
      changed();
    };
    """
  @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    var parent: NewsletterEditableParagraph
    var ready = false
    var value: String?
    var last: UUID?
    init(_ parent: NewsletterEditableParagraph) { self.parent = parent }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { ready = true; update(webView) }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
      decisionHandler(action.navigationType == .other && action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
      guard message.frameInfo.isMainFrame, let html = message.body as? String else { return }
      value = html
      parent.html = html
    }
    func update(_ web: WKWebView) {
      guard ready else { return }
      if parent.html != value {
        value = parent.html
        web.callAsyncJavaScript("globalThis.setValue(html)", arguments: ["html":parent.html],
                                in:nil, in:.defaultClient, completionHandler:nil)
      }
      if last != parent.command.id && !parent.command.name.isEmpty {
        web.callAsyncJavaScript("globalThis.format(cmd,arg)", arguments: ["cmd":parent.command.name,"arg":parent.command.argument],
                                in:nil, in:.defaultClient, completionHandler:nil)
      }
      last = parent.command.id
    }
  }
  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.defaultWebpagePreferences.allowsContentJavaScript = false
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(context.coordinator, contentWorld:.defaultClient, name:"html")
    config.userContentController.addUserScript(WKUserScript(source:Self.scripts, injectionTime:.atDocumentEnd,
      forMainFrameOnly:true, in:.defaultClient))
    let web = WKWebView(frame:.zero, configuration:config)
    web.navigationDelegate = context.coordinator
    web.loadHTMLString("""
      <!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>:root{color-scheme:light dark}body{font:17px -apple-system;margin:4px}main{min-height:110px;outline:none}</style>
      <main contenteditable="true"></main>
      """, baseURL:nil)
    return web
  }
  func updateUIView(_ web: WKWebView, context: Context) {
    context.coordinator.parent = self
    context.coordinator.update(web)
  }
  static func dismantleUIView(_ web: WKWebView, coordinator: Coordinator) {
    web.configuration.userContentController.removeScriptMessageHandler(forName:"html", contentWorld:.defaultClient)
    web.navigationDelegate = nil
  }
}
