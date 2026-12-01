package com.example.dailyplanner.data.sync

import android.net.Uri

/** Builds the Yandex OAuth authorization URL (implicit grant). */
object YandexOAuth {

    /**
     * Returns the URL the browser should open. Yandex then redirects to
     * [YandexConfig.REDIRECT_URI] with the access token in the fragment:
     * `dailyplanner://oauth#access_token=...`.
     */
    fun authorizeUri(): Uri =
        Uri.parse(YandexConfig.AUTH_ENDPOINT).buildUpon()
            .appendQueryParameter("response_type", "token")
            .appendQueryParameter("client_id", YandexConfig.CLIENT_ID)
            .appendQueryParameter("redirect_uri", YandexConfig.REDIRECT_URI)
            .appendQueryParameter("scope", YandexConfig.SCOPE)
            .build()
}
