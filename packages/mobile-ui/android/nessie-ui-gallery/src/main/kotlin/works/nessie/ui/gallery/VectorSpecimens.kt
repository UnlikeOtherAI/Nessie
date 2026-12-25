package works.nessie.ui.gallery

import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import works.nessie.ui.NessieDiagramStyle
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieVectorDocument
import works.nessie.ui.NessieVectorImage

private val vectorSample = NessieVectorDocument.read(
    """
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120">
      <title>Where the parcel goes</title>
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop offset="0" stop-color="#cfe3ff"/><stop offset="1" stop-color="#ffffff"/>
        </linearGradient>
        <marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M0 0L10 5L0 10z" fill="#2f6fd0"/>
        </marker>
      </defs>
      <rect width="240" height="120" rx="8" fill="url(#sky)"/>
      <path d="M20 82L44 60L68 82V104H20z" fill="#c07817"/>
      <rect x="38" y="86" width="12" height="18" fill="#ffffff"/>
      <path d="M76 78C110 30 140 30 172 72" fill="none" stroke="#2f6fd0" stroke-width="3" stroke-dasharray="6 4"
        marker-end="url(#tip)"/>
      <circle cx="190" cy="88" r="16" fill="#2f8f55"/>
      <text x="44" y="116" font-size="10" text-anchor="middle" fill="#374151">Warehouse</text>
      <text x="190" y="116" font-size="10" text-anchor="middle" fill="#374151">Customer</text>
    </svg>
    """.trimIndent().toByteArray(),
)

/** One drawing in the two ways it stands in a screen. */
@Composable
internal fun VectorSpecimens() {
    val drawing = vectorSample ?: return
    NessieVectorImage(drawing, onExpand = noop)
    NessieVectorImage(
        drawing, Modifier.height(NessieSize.workflowHeight), style = NessieDiagramStyle.Explorable,
        labels = workflowLabels,
    )
}
