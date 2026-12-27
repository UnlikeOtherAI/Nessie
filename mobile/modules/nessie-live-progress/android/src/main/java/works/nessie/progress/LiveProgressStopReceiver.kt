package works.nessie.progress

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/** The person pressed Stop or swiped the notification away. The work itself goes on. */
class LiveProgressStopReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.data?.schemeSpecificPart ?: return
        val key = intent.getStringExtra(KEY) ?: return
        LiveProgressMemory.seen(context) { it.dismiss(key) }
        LiveProgressNotification.remove(context, id)
        val pending = goAsync()
        thread {
            try {
                report(context, key)
            } finally {
                pending.finish()
            }
        }
    }

    internal companion object {
        private const val KEY = "key"
        private const val TIMEOUT_MS = 4000

        /** The address tells the intents of two notifications apart; Android ignores extras for that. */
        fun intent(context: Context, message: LiveProgressMessage): PendingIntent = PendingIntent.getBroadcast(
            context, 0,
            Intent(context, LiveProgressStopReceiver::class.java)
                .setData(Uri.fromParts("nessie-live-progress", message.id, null)).putExtra(KEY, message.key),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

        /**
         * Tells the server that this phone does not show it any more. When that does not arrive, the next message for
         * it asks again ([NessieMessagingService]). Not for the main thread.
         */
        fun report(context: Context, key: String) {
            val origin = LiveProgressMemory.apiOrigin(context) ?: return
            val body = JSONObject().put("key", key).put("dismissed", true).toString()
            try {
                val address = URL("$origin/api/v1/messaging/live-progress/devices/report")
                val connection = address.openConnection() as HttpURLConnection
                connection.connectTimeout = TIMEOUT_MS
                connection.readTimeout = TIMEOUT_MS
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toByteArray()) }
                connection.responseCode
                connection.disconnect()
            } catch (error: IOException) {
                Log.w("NessieLiveProgress", "The server was not told of a dismissal", error)
            }
        }
    }
}
