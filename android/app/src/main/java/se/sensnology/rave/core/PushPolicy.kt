package se.sensnology.rave.core

import org.json.JSONException
import org.json.JSONObject

/**
 * When the app registers for push again. A registration is the FCM token → relay `push_ref` →
 * `POST /api/push/native` (through the page). [Plan.NEW_TOKEN] also drops the FCM token first, so
 * the relay and FCM see a new one.
 */
object PushPolicy {
    /** Registered again at least this often, so a ref the relay will stop opening is replaced. */
    const val REFRESH_MS = 30L * 24 * 60 * 60 * 1000

    enum class Plan { NONE, REGISTER, NEW_TOKEN }

    private val REF_ERROR = Regex("""\b(invalid_ref|unknown_ref)\b""")

    /** The relay or Rave said the ref is no good (`invalid_ref`, `unknown_ref`). */
    fun isRefError(error: String?): Boolean = error != null && REF_ERROR.containsMatchIn(error)

    /**
     * What to do when the page is ready. [listed]: whether `GET /api/push/devices` lists this
     * device (`current`), null when that was not asked or could not be answered.
     */
    fun onReady(pushEnabled: Boolean, reregisterPending: Boolean, lastRegisteredAt: Long, now: Long, listed: Boolean?): Plan =
        when {
            !pushEnabled -> Plan.NONE
            listed == false -> Plan.NEW_TOKEN
            reregisterPending -> Plan.REGISTER
            isDue(lastRegisteredAt, now) -> Plan.REGISTER
            else -> Plan.NONE
        }

    /**
     * Whether to ask, once, about notifications: the page reported an unread count (so someone is
     * signed in), push is off on this device and the question was not asked before.
     */
    fun offerAfterSignIn(pushEnabled: Boolean, offered: Boolean): Boolean = !pushEnabled && !offered

    /** Never registered, registered [REFRESH_MS] ago or more, or the clock went back. */
    fun isDue(lastRegisteredAt: Long, now: Long): Boolean =
        lastRegisteredAt <= 0 || now < lastRegisteredAt || now - lastRegisteredAt >= REFRESH_MS

    /** After a failed registration: once more with a new token on a ref error, else nothing. */
    fun afterFailure(error: String?, attemptHadNewToken: Boolean): Plan =
        if (isRefError(error) && !attemptHadNewToken) Plan.NEW_TOKEN else Plan.NONE

    /**
     * Whether the `GET /api/push/devices` answer (sent with `X-Native-Device`) lists this device:
     * an `app` device marked `current`. Null for anything that is not that answer.
     */
    fun deviceListed(json: String): Boolean? = try {
        val devices = JSONObject(json).optJSONArray("devices") ?: return null
        (0 until devices.length()).any { i ->
            val d = devices.optJSONObject(i)
            d != null && d.optString("service") == "app" && d.optBoolean("current", false)
        }
    } catch (_: JSONException) {
        null
    }
}

/** The page signing out of Rave (all its mailboxes in this WebView): `POST <origin>/api/auth/logout`. */
object SignOut {
    const val PATH = "/api/auth/logout"

    fun isSignOut(method: String?, url: String, origin: Origin): Boolean {
        if (!method.equals("POST", ignoreCase = true)) return false
        if (Origin.of(url) != origin) return false
        val path = try {
            java.net.URI(url).rawPath
        } catch (_: Exception) {
            return false
        }
        return path == PATH
    }
}
