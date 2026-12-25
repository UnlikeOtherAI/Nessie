package works.nessie.chat

import android.content.Context
import java.io.File

/**
 * What builds with a web page kept on this device and nothing reads any more: a person's mail files, their voice
 * recordings, and who the page last resumed. `earlier-builds.ts` does the same for the JavaScript storage.
 */
internal object EarlierBuilds {
    private val folders = listOf("mail-attachments", "nessie-chat-recordings")
    private const val RESUMED = "nessie-return"

    fun forget(context: Context) {
        for (folder in folders) File(context.cacheDir, folder).deleteRecursively()
        context.deleteSharedPreferences(RESUMED)
    }
}
