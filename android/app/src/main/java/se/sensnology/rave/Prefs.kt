package se.sensnology.rave

import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import se.sensnology.rave.core.Origin
import java.util.UUID

/** The app's own small settings. Not backed up (allowBackup=false). */
class Prefs(context: Context) {
    private val sp: SharedPreferences = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    var origin: Origin?
        get() = Origin.of(sp.getString(KEY_ORIGIN, null))?.takeIf { it.scheme == "https" }
        set(value) = sp.edit().putString(KEY_ORIGIN, value?.toString()).apply()

    /** The Rave server's `native_push_relay`, from its last health answer. */
    var relayUrl: String?
        get() = sp.getString(KEY_RELAY, null)
        set(value) = sp.edit().putString(KEY_RELAY, value).apply()

    /** Stable per install and server; the Rave server keys this device's push registration on it. */
    val deviceId: String
        get() = sp.getString(KEY_DEVICE_ID, null) ?: UUID.randomUUID().toString().also {
            sp.edit().putString(KEY_DEVICE_ID, it).apply()
        }

    /** The page turned push on and the server accepted the registration. */
    var pushEnabled: Boolean
        get() = sp.getBoolean(KEY_PUSH, false)
        set(value) = sp.edit().putBoolean(KEY_PUSH, value).apply()

    /** The FCM token rotated while no page was there to pass the new registration on. */
    var reregisterPending: Boolean
        get() = sp.getBoolean(KEY_REREGISTER, false)
        set(value) = sp.edit().putBoolean(KEY_REREGISTER, value).apply()

    /** Wipe all WebView data before the next WebView is made (set by "Change server"). */
    var wipeWebViewPending: Boolean
        get() = sp.getBoolean(KEY_WIPE, false)
        @SuppressLint("ApplySharedPref") // must be on disk before the process restarts
        set(value) {
            sp.edit().putBoolean(KEY_WIPE, value).commit()
        }

    /** The WebView version last warned about, so the warning is shown once per version. */
    var warnedWebView: String?
        get() = sp.getString(KEY_WARNED_WEBVIEW, null)
        set(value) = sp.edit().putString(KEY_WARNED_WEBVIEW, value).apply()

    /** The push receiver keys, wrapped by a Keystore key (see PushKeys). */
    fun getRaw(key: String): String? = sp.getString(key, null)
    fun putRaw(key: String, value: String?) {
        sp.edit().putString(key, value).apply()
    }

    /** Everything about the server; the WebView wipe flag survives. */
    @SuppressLint("ApplySharedPref") // must be on disk before the process restarts
    fun resetServer() {
        val wipe = wipeWebViewPending
        sp.edit().clear().putBoolean(KEY_WIPE, wipe).commit()
    }

    companion object {
        private const val FILE = "rave"
        private const val KEY_ORIGIN = "origin"
        private const val KEY_RELAY = "relay_url"
        private const val KEY_DEVICE_ID = "device_id"
        private const val KEY_PUSH = "push_enabled"
        private const val KEY_WIPE = "wipe_webview"
        private const val KEY_REREGISTER = "reregister_pending"
        private const val KEY_WARNED_WEBVIEW = "warned_webview"
    }
}
