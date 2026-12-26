package works.nessie.progress

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Shows one live progress as if its message had arrived. Every text extra is a field of the message data, and `content`
 * is its JSON:
 *
 *     adb shell am broadcast -n works.nessie.pagesprobe/works.nessie.progress.LiveProgressProbe \
 *       --es kind live_progress --es id 1 --es key k --es agentName Tabitha --es path /channels/c-1 --es revision 1 \
 *       --es ended false --es removed false --es content '{"state":"working", ...}'
 */
class LiveProgressProbe : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val extras = intent.extras ?: return
        val data = extras.keySet().mapNotNull { name -> extras.getString(name)?.let { name to it } }.toMap()
        val message = requireNotNull(LiveProgressMessage.of(data)) { "Not a live progress message: $data" }
        if (message.removed) LiveProgressNotification.remove(context, message.id)
        else LiveProgressNotification.show(context, message)
    }
}
