package se.sensnology.rave.push

import android.util.Base64
import android.util.Log
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import se.sensnology.rave.Prefs
import se.sensnology.rave.core.PushPayload
import se.sensnology.rave.core.WebPushCrypto

/**
 * FCM data messages from the relay: `{"t": kind, "d": base64url(aes128gcm ciphertext)}`, the same
 * encrypted payload a browser would get by Web Push. Every message posts a notification (FCM
 * deprioritises apps whose high-priority messages show nothing); unreadable ones a generic one.
 */
class RaveMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val payload = decrypt(data["d"])
        if (payload != null) {
            Notifier.show(applicationContext, payload)
        } else {
            Notifier.showGeneric(applicationContext)
        }
    }

    private fun decrypt(d: String?): PushPayload? {
        if (d.isNullOrEmpty() || d.length > 8192) return null
        return try {
            val keys = PushKeys(applicationContext).load() ?: return null
            val bytes = Base64.decode(d, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            val plain = WebPushCrypto.decrypt(bytes, keys.privateKey, keys.publicPoint, keys.authSecret)
            PushPayload.parse(String(plain, Charsets.UTF_8))
        } catch (e: Exception) {
            Log.w(TAG, "Push message not readable: ${e.javaClass.simpleName}")
            null
        }
    }

    /** A rotated token: the page must hand the server a new registration (done on next app start). */
    @Suppress("OVERRIDE_DEPRECATION")
    override fun onNewToken(token: String) = tokenChanged()

    /** The same, from the newer registration API, should Firebase hand it out that way. */
    override fun onRegistered(token: String) = tokenChanged()

    private fun tokenChanged() {
        val prefs = Prefs(applicationContext)
        if (!prefs.pushEnabled) return
        prefs.reregisterPending = true
        PushEvents.tokenChanged?.invoke()
    }

    companion object {
        private const val TAG = "RavePush"
    }
}

/** A running activity listens here to re-register at once when the token rotates. */
object PushEvents {
    @Volatile
    var tokenChanged: (() -> Unit)? = null
}
