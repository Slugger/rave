package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OAuthBounceTest {
    private val origin = Origin("https", "mail.example.com", 443)

    @Test
    fun rebuildsTheCallbackOnTheOrigin() {
        val url = OAuthBounce.rebuild(
            "se.sensnology.rave:/oauth-callback?code=4%2F0Ab%2Bc&state=s1&path=%2Fapi%2Fcalendar%2Fgoogle%2Fcallback",
            origin,
        )
        assertEquals("https://mail.example.com/api/calendar/google/callback?code=4%2F0Ab%2Bc&state=s1", url)
    }

    @Test
    fun forwardsOnlyWhitelistedParametersInOrder() {
        val url = OAuthBounce.rebuild(
            "se.sensnology.rave:/oauth-callback?path=/api/fetch-accounts/oauth/microsoft/callback" +
                "&next=https://evil.example&scope=mail&state=abc&code=xyz&session_state=1",
            origin,
        )
        assertEquals(
            "https://mail.example.com/api/fetch-accounts/oauth/microsoft/callback?code=xyz&state=abc&scope=mail",
            url,
        )
    }

    @Test
    fun forwardsProviderErrors() {
        val url = OAuthBounce.rebuild(
            "se.sensnology.rave:/oauth-callback?error=access_denied&state=abc&path=/api/calendar/google/callback",
            origin,
        )
        assertEquals("https://mail.example.com/api/calendar/google/callback?state=abc&error=access_denied", url)
    }

    @Test
    fun keepsANonDefaultPort() {
        val o = Origin("https", "rave.lan", 8443)
        assertEquals(
            "https://rave.lan:8443/api/calendar/google/callback?code=c&state=s",
            OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&state=s&path=/api/calendar/google/callback", o),
        )
    }

    @Test
    fun rejectsOtherPaths() {
        listOf(
            "/api/auth/logout",
            "/api/calendar/google/callback/../../auth/logout",
            "/api/calendar/google/callback?x=1",
            "https://evil.example/api/calendar/google/callback",
            "//evil.example/api/calendar/google/callback",
            "/mail",
            "",
        ).forEach { path ->
            val enc = java.net.URLEncoder.encode(path, "UTF-8")
            assertNull(path, OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&state=s&path=$enc", origin))
        }
    }

    @Test
    fun rejectsMissingOrRepeatedParameters() {
        val p = "path=/api/calendar/google/callback"
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&$p", origin)) // no state
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?state=s&$p", origin)) // no code/error
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&state=s", origin)) // no path
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&code=d&state=s&$p", origin))
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&state=s&$p&$p", origin))
    }

    @Test
    fun rejectsOtherSchemesAndHosts() {
        val q = "?code=c&state=s&path=/api/calendar/google/callback"
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/other$q", origin))
        assertNull(OAuthBounce.rebuild("se.sensnology.rave://evil.example/oauth-callback$q", origin))
        assertNull(OAuthBounce.rebuild("https://mail.example.com/oauth-callback$q", origin))
        assertNull(OAuthBounce.rebuild("se.sensnology.ravex:/oauth-callback$q", origin))
    }
}
