package works.nessie.progress

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/** Shows live progress, also while the app is not running, and leaves every other message to Expo. */
class NessieMessagingService : ExpoFirebaseMessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        if (!LiveProgressMessage.isOne(remoteMessage.data)) return super.onMessageReceived(remoteMessage)
        val message = LiveProgressMessage.of(remoteMessage.data) ?: return
        val (dismissed, current) = LiveProgressMemory.seen(this) {
            it.isDismissed(message.key) to it.advance(message.key, message.revision)
        }
        when {
            // The server did not hear of it, or this one was on its way already.
            dismissed -> if (!message.ended) LiveProgressStopReceiver.report(this, message.key)
            !current -> Unit
            message.removed -> LiveProgressNotification.remove(this, message.id)
            else -> LiveProgressNotification.show(this, message)
        }
    }
}
