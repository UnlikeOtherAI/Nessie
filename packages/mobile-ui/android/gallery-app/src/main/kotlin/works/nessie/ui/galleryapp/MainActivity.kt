package works.nessie.ui.galleryapp

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import works.nessie.ui.gallery.NessieGallery

/**
 * Shows the gallery. It opens on the index, on one page when started with
 * `nessieui://gallery/<page id>?scheme=light|dark` or extras `page`/`scheme`, or exports every
 * page as PNGs for phone and tablet when started with `--es export_snapshots 1`.
 */
class MainActivity : ComponentActivity() {
    private var request by mutableStateOf(Request(page = null, dark = null))
    private val exportScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var isExporting = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (intent.getStringExtra("export_snapshots") == "1") {
            startExport(intent)
            return
        }
        enableEdgeToEdge()
        request = read(intent)
        setContent {
            key(request) {
                NessieGallery(initialPage = request.page, initialDark = request.dark, onDarkChange = ::tintSystemBars)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // A font-scale or rotation change recreates the activity with its latest deep link.
        setIntent(intent)
        if (intent.getStringExtra("export_snapshots") == "1") {
            startExport(intent)
            return
        }
        request = read(intent)
    }

    override fun onDestroy() {
        exportScope.cancel()
        super.onDestroy()
    }

    private fun startExport(intent: Intent) {
        if (isExporting) return
        isExporting = true
        val rawFactors = intent.getStringExtra("form_factors")?.split(",")?.map { it.trim().lowercase() }
        val factors = rawFactors
            ?.mapNotNull { name -> SnapshotFormFactor.entries.firstOrNull { it.folder == name } }
            ?.takeIf { it.isNotEmpty() }
            ?: SnapshotFormFactor.entries
        val pages = intent.getStringExtra("pages")?.split(",")?.map { it.trim() }?.filter { it.isNotEmpty() }
        val rawRunId = intent.getStringExtra("run_id").orEmpty().filter { it.isLetterOrDigit() || it == '-' || it == '_' }
        val runId = rawRunId.ifEmpty { "latest" }
        exportScope.launch {
            try {
                exportGallerySnapshots(this@MainActivity, factors, pages, runId)
            } finally {
                isExporting = false
                finish()
            }
        }
    }

    /** The top bar stays navy in both themes. The bottom surface follows the gallery. */
    private fun tintSystemBars(dark: Boolean) {
        val style = if (dark) {
            SystemBarStyle.dark(Color.TRANSPARENT)
        } else {
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        }
        enableEdgeToEdge(statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT), navigationBarStyle = style)
    }

    private fun read(intent: Intent): Request {
        val link = intent.data
        val page = link?.lastPathSegment ?: intent.getStringExtra("page")
        val dark = when (link?.getQueryParameter("scheme") ?: intent.getStringExtra("scheme")) {
            "dark" -> true
            "light" -> false
            else -> null
        }
        return Request(page, dark)
    }

    private data class Request(val page: String?, val dark: Boolean?)
}
