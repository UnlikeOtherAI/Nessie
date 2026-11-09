package expo.modules.nessiekelpie

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import android.content.Intent

/** The view, toolbar, tabs and settings all come from the Kelpie SDK. */
class KelpieBrowserActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val browser = KelpieBrowserService.current?.attach(this)
        if (browser == null) { finish(); return }
        (browser.view().parent as? android.view.ViewGroup)?.removeView(browser.view())
        setContentView(browser.view())
        onBackPressedDispatcher.addCallback(this) { returnToNessie() }
    }

    internal fun returnToNessie() {
        val home = packageManager.getLaunchIntentForPackage(packageName) ?: return
        home.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP
        startActivity(home)
    }

    override fun onResume() { super.onResume(); KelpieBrowserService.current?.presented() }

    override fun onDestroy() {
        if (!isChangingConfigurations) KelpieBrowserService.current?.close()
        super.onDestroy()
    }
}
