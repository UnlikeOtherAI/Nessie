import NessieUI
import SwiftUI

private let drawnSample = NessieDrawnDocument(json: """
  {"width":640,"fill":"#f4f5f7","root":{"layout":"column","padding":[24,24,24,24],"gaps":[16,16],"children":[
  {"layout":"row","align":"center","justify":"between","children":[
  {"role":"heading","level":1,"runs":[{"text":"Orders","size":28,"color":"#111827","weight":700}]},
  {"layout":"row","padding":[10,16,10,16],"corners":[8,8,8,8],"fill":"#2f6fd0","action":"new","role":"button",
  "children":[{"runs":[{"text":"New order","size":16,"color":"#ffffff","weight":600}],"single":true}]}]},
  {"layout":"grid","gaps":[12,12],"tracks":[{"share":1},{"share":1},{"share":1}],"children":[
  {"layout":"column","gaps":[4,4],"padding":[16,16,16,16],"corners":[10,10,10,10],"fill":"#ffffff",
  "edges":[{"width":1,"color":"#d9dde3"},{"width":1,"color":"#d9dde3"},
  {"width":1,"color":"#d9dde3"},{"width":1,"color":"#d9dde3"}],"children":[
  {"runs":[{"text":"12","size":24,"color":"#111827","weight":700}]},
  {"runs":[{"text":"To pack","size":14,"color":"#6b7280"}]}]},
  {"layout":"column","gaps":[4,4],"padding":[16,16,16,16],"corners":[10,10,10,10],"fill":"#ffffff",
  "edges":[{"width":1,"color":"#d9dde3"},{"width":1,"color":"#d9dde3"},
  {"width":1,"color":"#d9dde3"},{"width":1,"color":"#d9dde3"}],"children":[
  {"runs":[{"text":"8","size":24,"color":"#111827","weight":700}]},
  {"runs":[{"text":"On the way","size":14,"color":"#6b7280"}]}]},
  {"layout":"column","gaps":[4,4],"padding":[16,16,16,16],"corners":[10,10,10,10],"fill":"#ffffff",
  "edges":[{"width":1,"color":"#d9dde3"},{"width":1,"color":"#d9dde3"},
  {"width":1,"color":"#d9dde3"},{"width":1,"color":"#d9dde3"}],"children":[
  {"runs":[{"text":"2","size":24,"color":"#b42318","weight":700}]},
  {"runs":[{"text":"Late","size":14,"color":"#6b7280"}]}]}]},
  {"runs":[{"text":"Two parcels are late. ","size":16,"color":"#374151"},
  {"text":"See which ones","size":16,"color":"#2f6fd0","underline":true,"action":"late"}],"line":24}]}}
  """)

/// One page in the two ways it stands in a screen.
struct DrawnSpecimens: View {
  @State private var tapped = ""

  var body: some View {
    if let drawnSample {
      NessieDrawnPage(drawnSample, label: "Orders") { tapped = $0 }
      if !tapped.isEmpty { Text(tapped).nessieText(.caption, .inkMuted) }
      NessieDrawnPage(drawnSample, label: "Orders", style: .explorable, labels: workflowLabels) { tapped = $0 }
        .frame(height: NessieSize.workflowHeight)
    }
  }
}
