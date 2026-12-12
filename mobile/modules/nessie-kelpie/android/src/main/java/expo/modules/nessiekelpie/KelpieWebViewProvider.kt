package expo.modules.nessiekelpie

import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.webkit.WebView

/** Runs in :kelpie before Application.onCreate and before any SDK WebView API. */
class KelpieWebViewProvider : ContentProvider() {
    override fun onCreate(): Boolean {
        if (Build.VERSION.SDK_INT < 28) error("The browser process requires Android 28")
        val owner = checkNotNull(context)
        check(Application.getProcessName() == owner.packageName + ":kelpie")
        // Android requires a different directory for each process using WebView.
        // Per-person MULTI_PROFILE stores then live inside this isolated process directory.
        WebView.setDataDirectorySuffix("kelpie")
        return true
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
                       selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = unsupported()
    override fun getType(uri: Uri): String? = unsupported()
    override fun insert(uri: Uri, values: ContentValues?): Uri? = unsupported()
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = unsupported()
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = unsupported()

    private fun unsupported(): Nothing = throw UnsupportedOperationException("No content access")
}
