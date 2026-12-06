package se.sensnology.rave.core

import org.json.JSONException
import org.json.JSONObject

/** What `GET <origin>/api/health` said. */
sealed class Health {
    /** A Rave server; [pushRelay] is its `native_push_relay` (null: no native push there). */
    data class Rave(val status: String, val pushRelay: String?) : Health()

    /** Something answered, but not Rave's health JSON (an auth proxy's sign-in, another site). */
    data class NotRave(val httpCode: Int, val contentType: String?, val finalUrl: String?) : Health()

    companion object {
        fun parse(httpCode: Int, contentType: String?, body: String, finalUrl: String?): Health {
            if (httpCode == 200 && body.trimStart().startsWith("{")) {
                try {
                    val o = JSONObject(body)
                    val status = o.opt("status") as? String
                    if (status != null) {
                        return Rave(status, relayUrl(o.opt("native_push_relay") as? String))
                    }
                } catch (_: JSONException) {
                }
            }
            return NotRave(httpCode, contentType, finalUrl)
        }

        /** An https relay base URL without a trailing slash, or null. */
        fun relayUrl(value: String?): String? {
            val v = value?.trim()?.trimEnd('/') ?: return null
            if (v.isEmpty() || v.equals("off", ignoreCase = true)) return null
            val origin = Origin.of(v) ?: return null
            if (origin.scheme != "https") return null
            if (v.contains('?') || v.contains('#')) return null
            return v
        }
    }
}
