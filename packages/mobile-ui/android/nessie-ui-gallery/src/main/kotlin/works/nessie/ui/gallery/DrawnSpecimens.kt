package works.nessie.ui.gallery

import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import works.nessie.ui.NessieDiagramStyle
import works.nessie.ui.NessieDrawnDocument
import works.nessie.ui.NessieDrawnPage
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextRole

private val drawnSample = NessieDrawnDocument.read(
    """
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
    """,
)

/** One page in the two ways it stands in a screen. */
@Composable
internal fun DrawnSpecimens() {
    val page = drawnSample ?: return
    var tapped by remember { mutableStateOf("") }
    NessieDrawnPage(page, label = "Orders") { tapped = it }
    if (tapped.isNotEmpty()) NessieText(tapped, role = NessieTextRole.Caption)
    NessieDrawnPage(
        page, Modifier.height(NessieSize.workflowHeight), label = "Orders", style = NessieDiagramStyle.Explorable,
        labels = workflowLabels,
    ) { tapped = it }
}
