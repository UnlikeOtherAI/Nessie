package expo.modules.nessiedictation

import org.json.JSONObject
import java.io.File

object DictationCore {
    init { System.loadLibrary("nessie_dictation") }
    external fun settings(path: String): String
    external fun history(path: String): String
    /** The process-wide writer handle shared by the app module and the keyboard. */
    external fun request(path: String, action: String, value: String, session: String): String

    fun database(filesDir: File): String = File(filesDir, "dictation.sqlite3").absolutePath
}

/** The core's session API: admission, corrected completion and cancellation. */
internal interface DictationSessions {
    /** A decimal session token, or null when the core refuses admission. */
    fun begin(samples: Int): String?
    /** The dictionary-corrected transcript the core saved (or not, per retention). */
    fun complete(session: String, transcript: String): String
    fun cancel(session: String)
}

internal class CoreSessions(filesDir: File) : DictationSessions {
    private val path = DictationCore.database(filesDir)

    override fun begin(samples: Int): String? = try {
        JSONObject(DictationCore.request(path, "begin", samples.toString(), "")).getString("session")
    } catch (_: IllegalStateException) { null }

    override fun complete(session: String, transcript: String): String =
        JSONObject(DictationCore.request(path, "complete", transcript, session)).getString("transcript")

    override fun cancel(session: String) {
        try { DictationCore.request(path, "cancel", "", session) } catch (_: IllegalStateException) { }
    }
}
