package se.sensnology.rave

import android.app.Application
import android.util.Log
import se.sensnology.rave.push.Notifier
import java.io.File

class RaveApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val prefs = Prefs(this)
        if (prefs.wipeWebViewPending) {
            // "Change server" restarted the process: no WebView exists yet, so its whole data
            // directory (cookies, storage, service workers, caches) can go.
            wipeWebViewData()
            prefs.wipeWebViewPending = false
        }
        Notifier.createChannels(this)
        if (!BuildConfig.PUSH_CONFIGURED) {
            Log.i(TAG, "Push notifications disabled: built without google-services.json")
        }
    }

    private fun wipeWebViewData() {
        val dirs = listOf(File(applicationInfo.dataDir, "app_webview"), File(cacheDir, "WebView")) +
            (cacheDir.listFiles()?.toList() ?: emptyList())
        for (dir in dirs) {
            if (dir.exists() && !dir.deleteRecursively()) Log.w(TAG, "Could not delete ${dir.name}")
        }
        Log.i(TAG, "WebView data wiped after a server change")
    }

    companion object {
        private const val TAG = "Rave"
    }
}
