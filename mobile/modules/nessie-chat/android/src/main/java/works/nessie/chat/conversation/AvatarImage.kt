package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.Base64
import com.caverock.androidsvg.SVG
import java.io.ByteArrayOutputStream

private const val portraitEdge = 160

// Permit a standalone drawing only. Do not let a document declare entities or
// load style sheets, images or other files as part of a portrait request.
internal fun avatarDrawing(bytes: ByteArray): String? {
    if (bytes.size !in 1..256 * 1024) return null
    val xml = bytes.toString(Charsets.UTF_8).removePrefix("\uFEFF")
    if ("<!DOCTYPE" in xml || "<!ENTITY" in xml || "<?xml-stylesheet" in xml ||
        xml.count { it == '<' } > 2048) return null
    return xml
}

/** Called on the HTTP worker for authenticated avatar reads only. The grant's
 * existing picture cache keeps just the raster, never the drawing or a WebView. */
internal fun avatarDataUrl(mime: String, bytes: ByteArray): String {
    if (mime != "image/svg+xml") return "data:$mime;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
    val drawing = avatarDrawing(bytes) ?: return ""
    return try {
        // AndroidSVG has no external file resolver. Leave it that way.
        val svg = SVG.getFromString(drawing)
        if (svg.documentViewBox == null) {
            val width = svg.documentWidth
            val height = svg.documentHeight
            if (width <= 0 || height <= 0 || !width.isFinite() || !height.isFinite()) return ""
            svg.setDocumentViewBox(0f, 0f, width, height)
        }
        svg.setDocumentWidth(portraitEdge.toFloat())
        svg.setDocumentHeight(portraitEdge.toFloat())
        val image = Bitmap.createBitmap(portraitEdge, portraitEdge, Bitmap.Config.ARGB_8888)
        try {
            svg.renderToCanvas(Canvas(image))
            val png = ByteArrayOutputStream()
            if (!image.compress(Bitmap.CompressFormat.PNG, 100, png)) return ""
            "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP)
        } finally {
            image.recycle()
        }
    } catch (_: Exception) {
        // Unsupported artwork should let the directory try its next source.
        ""
    }
}
