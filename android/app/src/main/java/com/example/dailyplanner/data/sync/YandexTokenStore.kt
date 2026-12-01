package com.example.dailyplanner.data.sync

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.first

private val Context.yandexDataStore by preferencesDataStore(name = "yandex")

/**
 * Persists the Yandex OAuth access token (and the linked login) so the app can
 * sync without re-authorizing on every launch. Mirrors [com.example.dailyplanner.data.SessionStore].
 */
class YandexTokenStore(private val context: Context) {

    private object Keys {
        val accessToken = stringPreferencesKey("access_token")
        val login = stringPreferencesKey("login")
    }

    suspend fun token(): String? =
        context.yandexDataStore.data.first()[Keys.accessToken]

    suspend fun login(): String? =
        context.yandexDataStore.data.first()[Keys.login]

    suspend fun save(token: String, login: String?) {
        context.yandexDataStore.edit { prefs ->
            prefs[Keys.accessToken] = token
            if (login != null) prefs[Keys.login] = login
        }
    }

    suspend fun clear() {
        context.yandexDataStore.edit { prefs ->
            prefs.remove(Keys.accessToken)
            prefs.remove(Keys.login)
        }
    }
}
