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
import works.nessie.ui.gallery.NessieGallery

/**
 * Shows the gallery. It opens on the index, or on one page when it is started with
 * `nessieui://gallery/<page id>?scheme=light|dark` or with the extras `page` and `scheme`.
 */
class MainActivity : ComponentActivity() {
    private var request by mutableStateOf(Request(page = null, dark = null))

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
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
        request = read(intent)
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
