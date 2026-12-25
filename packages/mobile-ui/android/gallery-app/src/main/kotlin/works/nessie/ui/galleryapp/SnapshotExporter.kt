package works.nessie.ui.galleryapp

import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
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

/** Paints in memory, where pictures that live on the graphics chip (an email's thumbnail) have to be copied first. */
private class SnapshotCanvas(target: Bitmap) : Canvas(target) {
    private fun Bitmap.readable(): Bitmap =
        if (config == Bitmap.Config.HARDWARE) copy(Bitmap.Config.ARGB_8888, false) else this

    override fun drawBitmap(bitmap: Bitmap, left: Float, top: Float, paint: Paint?) =
        super.drawBitmap(bitmap.readable(), left, top, paint)

    override fun drawBitmap(bitmap: Bitmap, src: Rect?, dst: Rect, paint: Paint?) =
        super.drawBitmap(bitmap.readable(), src, dst, paint)

    override fun drawBitmap(bitmap: Bitmap, src: Rect?, dst: RectF, paint: Paint?) =
        super.drawBitmap(bitmap.readable(), src, dst, paint)

    override fun drawBitmap(bitmap: Bitmap, matrix: Matrix, paint: Paint?) =
        super.drawBitmap(bitmap.readable(), matrix, paint)
}

internal enum class SnapshotFormFactor(val folder: String, val widthDp: Int, val heightDp: Int) {
    Phone("phone", 390, 844),
    Tablet("tablet", 820, 1180),
}

private const val SNAPSHOT_DENSITY = 2f
private const val MAX_HEIGHT_PX = 14_000
private const val SETTLE_NORMAL_MS = 350L
private val tallExampleHeightsDp = mapOf("example-overlay-states" to 1280)

/**
 * Renders every gallery page in light and dark themes across phone and tablet viewports and writes
 * PNG files into `snapshots/<runId>/<formFactor>/<page>-<theme>.png`.
 */
internal suspend fun exportGallerySnapshots(
    activity: ComponentActivity,
    formFactors: List<SnapshotFormFactor>,
    selectedPages: List<String>?,
    runId: String,
): Int {
    val rootDir = File(File(activity.getExternalFilesDir(null), "snapshots"), runId)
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

    val expectedFiles = mutableListOf<String>()
    var written = 0
    for (formFactor in formFactors) {
        val factorDir = File(rootDir, formFactor.folder).apply { mkdirs() }
        val widthPx = (formFactor.widthDp * SNAPSHOT_DENSITY).toInt()
        for ((themeName, isDark) in listOf("light" to false, "dark" to true)) {
            for (pageId in pageIds) {
                val isComponentPage = nessieGalleryPageIsComponentPage(pageId)
                val targetHeightDp = maxOf(formFactor.heightDp, tallExampleHeightsDp[pageId] ?: 0)
                val viewportHeightPx = (targetHeightDp * SNAPSHOT_DENSITY).toInt()
                val config = Configuration(activity.resources.configuration).apply {
                    screenWidthDp = formFactor.widthDp
                    screenHeightDp = targetHeightDp
                    smallestScreenWidthDp = minOf(formFactor.widthDp, targetHeightDp)
                }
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
                delay(SETTLE_NORMAL_MS)
                composeView.requestLayout()
                delay(150L)

                val measuredW = composeView.width.coerceAtLeast(widthPx)
                val measuredH = composeView.height.coerceIn(1, MAX_HEIGHT_PX)
                val bitmap = Bitmap.createBitmap(measuredW, measuredH, Bitmap.Config.ARGB_8888)
                try {
                    composeView.draw(SnapshotCanvas(bitmap))
                    val rel = "${formFactor.folder}/$pageId-$themeName.png"
                    val outFile = File(factorDir, "$pageId-$themeName.png")
                    FileOutputStream(outFile).use { stream ->
                        bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
                    }
                    expectedFiles.add(rel)
                    written += 1
                } finally {
                    bitmap.recycle()
                }
            }
        }
    }
    container.removeAllViews()
    File(rootDir, "manifest.txt").writeText(expectedFiles.joinToString("\n") + "\n")
    File(rootDir, "done.txt").writeText("NESSIE_SNAPSHOTS_WRITTEN $written\n")
    Log.i("NessieSnapshots", "NESSIE_SNAPSHOTS_WRITTEN $written run=$runId")
    return written
}
