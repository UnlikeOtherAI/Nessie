package works.nessie.progress

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** What JavaScript needs of live progress: what to register this phone with, and to clear it on sign-out. */
class NessieLiveProgressModule : Module() {
    private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

    override fun definition() = ModuleDefinition {
        Name("NessieLiveProgress")
        // Only an iPhone has something to register that changes.
        Events("onPhoneChange")

        Function("configure") { apiOrigin: String -> LiveProgressMemory.keepApiOrigin(context, apiOrigin) }

        AsyncFunction("phone") { emptyMap<String, String>() }

        AsyncFunction("clear") {
            LiveProgressMemory.seen(context) { it.dismissAll() }
            LiveProgressNotification.clear(context, others = false)
        }

        // Opening the app clears its messages; work that is still going on stays in sight.
        AsyncFunction("clearOtherNotifications") { LiveProgressNotification.clear(context, others = true) }
    }
}
