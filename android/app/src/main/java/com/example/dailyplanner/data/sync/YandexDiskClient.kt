package com.example.dailyplanner.data.sync

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

/** Error carrying the message to show the user. */
class YandexSyncException(message: String) : Exception(message)

/**
 * Minimal Yandex Disk REST client (app-folder only). Upload and download are
 * two-step: first ask the API for a pre-signed `href`, then talk to that URL
 * directly. The token is sent as `Authorization: OAuth <token>`.
 */
class YandexDiskClient(private val client: OkHttpClient = OkHttpClient()) {

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private fun appPath(name: String) = "app:/$name"

    /** Returns the Yandex login for the token, or null when unavailable. */
    suspend fun info(token: String): String? = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(apiUrl("/"))
            .header("Authorization", "OAuth $token")
            .build()
        client.newCall(request).execute().use { resp ->
            if (!resp.isSuccessful) return@withContext null
            val body = resp.body?.string() ?: return@withContext null
            val user = JSONObject(body).optJSONObject("user")
            val login = user?.optString("login")?.takeIf { it.isNotBlank() }
            login ?: user?.optString("display_name")?.takeIf { it.isNotBlank() }
        }
    }

    /** Uploads [content] to the app folder, overwriting any existing file. */
    suspend fun upload(token: String, path: String, content: String) {
        val href = withContext(Dispatchers.IO) {
            val url = apiUrl("/resources/upload")
                .newBuilder()
                .addQueryParameter("path", appPath(path))
                .addQueryParameter("overwrite", "true")
                .build()
            val request = Request.Builder()
                .url(url)
                .header("Authorization", "OAuth $token")
                .build()
            client.newCall(request).execute().use { resp ->
                val body = resp.body?.string()
                    ?: throw YandexSyncException("Empty upload URL response.")
                if (!resp.isSuccessful) {
                    throw YandexSyncException("Upload URL request failed (${resp.code}): $body")
                }
                JSONObject(body).getString("href")
            }
        }

        withContext(Dispatchers.IO) {
            val request = Request.Builder()
                .url(href)
                .put(content.toRequestBody(jsonMediaType))
                .build()
            client.newCall(request).execute().use { resp ->
                if (!resp.isSuccessful) throw YandexSyncException("Upload failed (${resp.code}).")
            }
        }
    }

    /** Downloads a file's contents, or returns null when no such file exists. */
    suspend fun download(token: String, path: String): String? = withContext(Dispatchers.IO) {
        val url = apiUrl("/resources/download")
            .newBuilder()
            .addQueryParameter("path", appPath(path))
            .build()
        val request = Request.Builder()
            .url(url)
            .header("Authorization", "OAuth $token")
            .build()
        val href = client.newCall(request).execute().use { resp ->
            if (resp.code == 404) return@withContext null
            val body = resp.body?.string()
                ?: throw YandexSyncException("Empty download URL response.")
            if (!resp.isSuccessful) {
                throw YandexSyncException("Download URL request failed (${resp.code}): $body")
            }
            JSONObject(body).getString("href")
        }

        val contentRequest = Request.Builder().url(href).get().build()
        client.newCall(contentRequest).execute().use { resp ->
            if (!resp.isSuccessful) throw YandexSyncException("Download failed (${resp.code}).")
            resp.body?.string()
        }
    }

    private fun apiUrl(path: String): okhttp3.HttpUrl =
        (YandexConfig.DISK_API + path).toHttpUrlOrNull()
            ?: error("Invalid Disk API URL")
}
