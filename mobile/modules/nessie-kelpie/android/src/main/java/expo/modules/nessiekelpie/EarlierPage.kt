package expo.modules.nessiekelpie

import android.content.Context
import java.io.File
import java.io.IOException

/**
 * What the web page of an earlier build kept in this app: its session cookie, its storage and its saved releases.
 *
 * Android gives the web engine one folder for each process. The page was the only one to open an engine in the app's
 * own process, so these folders are the page's alone. Kelpie runs in `:kelpie`, whose folders end in `_kelpie`
 * ([KelpieWebViewProvider]). The files go without starting an engine, which would take the main thread to do it.
 */
internal object EarlierPage {
    private const val DATA = "app_webview"
    private val caches = listOf("WebView", "org.chromium.android_webview")

    fun remove(context: Context) {
        val folders = listOf(File(context.dataDir, DATA)) + caches.map { File(context.cacheDir, it) }
        val left = folders.filter { it.exists() && !it.deleteRecursively() }
        if (left.isNotEmpty()) throw IOException("The data of the earlier web page is still here")
    }
}
