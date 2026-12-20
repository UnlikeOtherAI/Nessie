package works.nessie.ui.galleryapp

import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.Log
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import java.io.File
import java.io.FileOutputStream
import kotlinx.coroutines.delay
import works.nessie.ui.gallery.NessieGalleryPageContent
import works.nessie.ui.gallery.nessieGalleryPageIds
import works.nessie.ui.gallery.nessieGalleryPageIsComponentPage

internal enum class SnapshotFormFactor(val folder: String, val widthDp: Int, val heightDp: Int) {
    Phone("phone", 390, 844),
    Tablet("tablet", 820, 1180),
}

private const val SNAPSHOT_DENSITY = 2f
private const val MAX_HEIGHT_PX = 14_000
private const val SETTLE_NORMAL_MS = 350L
private const val SETTLE_WEBVIEW_MS = 900L
private val webViewPages = setOf("containers", "example-detail")

/**
 * Renders every gallery page in light and dark themes across phone and tablet viewports and writes
 * PNG files into the app's external files directory (`snapshots/<formFactor>/<page>-<theme>.png`).
 */
internal suspend fun exportGallerySnapshots(
    activity: ComponentActivity,
    formFactors: List<SnapshotFormFactor>,
    selectedPages: List<String>?,
): Int {
    val rootDir = File(activity.getExternalFilesDir(null), "snapshots")
    rootDir.deleteRecursively()
    rootDir.mkdirs()

    val pageIds = selectedPages?.filter { it in nessieGalleryPageIds }?.takeIf { it.isNotEmpty() }
        ?: nessieGalleryPageIds

    val hostScroll = ScrollView(activity).apply {
        isFillViewport = false
        layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
    }
    val horizontalScroll = HorizontalScrollView(activity).apply {
        isFillViewport = false
        layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        )
    }
    val container = FrameLayout(activity)
    horizontalScroll.addView(container)
    hostScroll.addView(horizontalScroll)
    activity.setContentView(hostScroll)

    var written = 0
    for (formFactor in formFactors) {
        val factorDir = File(rootDir, formFactor.folder).apply { mkdirs() }
        val widthPx = (formFactor.widthDp * SNAPSHOT_DENSITY).toInt()
        val viewportHeightPx = (formFactor.heightDp * SNAPSHOT_DENSITY).toInt()
        val config = Configuration(activity.resources.configuration).apply {
            screenWidthDp = formFactor.widthDp
            screenHeightDp = formFactor.heightDp
            smallestScreenWidthDp = minOf(formFactor.widthDp, formFactor.heightDp)
        }
        for ((themeName, isDark) in listOf("light" to false, "dark" to true)) {
            for (pageId in pageIds) {
                val isComponentPage = nessieGalleryPageIsComponentPage(pageId)
                val composeView = ComposeView(activity).apply {
                    layoutParams = FrameLayout.LayoutParams(
                        widthPx,
                        if (isComponentPage) ViewGroup.LayoutParams.WRAP_CONTENT else viewportHeightPx,
                    )
                    setContent {
                        CompositionLocalProvider(
                            LocalDensity provides Density(SNAPSHOT_DENSITY, 1f),
                            LocalConfiguration provides config,
                        ) {
                            NessieGalleryPageContent(pageId = pageId, dark = isDark)
                        }
                    }
                }
                container.removeAllViews()
                container.addView(composeView)
                delay(if (pageId in webViewPages) SETTLE_WEBVIEW_MS else SETTLE_NORMAL_MS)
                composeView.requestLayout()
                delay(120L)

                val measuredW = composeView.width.coerceAtLeast(widthPx)
                val measuredH = composeView.height.coerceIn(1, MAX_HEIGHT_PX)
                val bitmap = Bitmap.createBitmap(measuredW, measuredH, Bitmap.Config.ARGB_8888)
                try {
                    composeView.draw(Canvas(bitmap))
                    val outFile = File(factorDir, "$pageId-$themeName.png")
                    FileOutputStream(outFile).use { stream ->
                        bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
                    }
                    written += 1
                } finally {
                    bitmap.recycle()
                }
            }
        }
    }
    container.removeAllViews()
    File(rootDir, "done.txt").writeText("NESSIE_SNAPSHOTS_WRITTEN $written\n")
    Log.i("NessieSnapshots", "NESSIE_SNAPSHOTS_WRITTEN $written")
    return written
}
