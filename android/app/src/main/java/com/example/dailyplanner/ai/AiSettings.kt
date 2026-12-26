package com.example.dailyplanner.ai

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.doublePreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/** DeepSeek AI configuration. Only [apiKey] is required to use the AI tab. */
data class AiSettings(
    val apiKey: String = "",
    val model: String = MODEL_DEEPSEEK_CHAT,
    val temperature: Double = 0.7,
    val readOnly: Boolean = false
) {
    val hasApiKey: Boolean get() = apiKey.isNotBlank()

    companion object {
        const val MODEL_DEEPSEEK_CHAT = "deepseek-chat"
        const val MODEL_DEEPSEEK_REASONER = "deepseek-reasoner"
        /** Vision-capable model; required for photo attachments. */
        const val MODEL_DEEPSEEK_FLASH = "deepseek-flash"
        val MODELS = listOf(MODEL_DEEPSEEK_CHAT, MODEL_DEEPSEEK_REASONER, MODEL_DEEPSEEK_FLASH)

        /**
         * Models that accept image (`image_url`) content. The legacy
         * `deepseek-v4-flash-vision-exp` name is still accepted by the API.
         */
        val VISION_MODELS = listOf(MODEL_DEEPSEEK_FLASH, "deepseek-v4-flash-vision-exp")
    }
}

/** Whether a model name can see attached photos. */
fun aiModelSupportsVision(model: String): Boolean = model in AiSettings.VISION_MODELS

private val Context.aiDataStore by preferencesDataStore(name = "ai_settings")

/**
 * Persists [AiSettings] in DataStore. The API key is encrypted with
 * [SecretStore] before it is written; every other field is plain but benign.
 */
class AiSettingsStore(private val context: Context) {

    private val secretStore = SecretStore()

    private object Keys {
        val apiKey = stringPreferencesKey("api_key_encrypted")
        val model = stringPreferencesKey("model")
        val temperature = doublePreferencesKey("temperature")
        val readOnly = booleanPreferencesKey("read_only")
    }

    fun settings(): Flow<AiSettings> = context.aiDataStore.data.map { prefs ->
        val storedKey = prefs[Keys.apiKey]
        AiSettings(
            apiKey = storedKey?.let { secretStore.decrypt(it) } ?: "",
            model = prefs[Keys.model] ?: AiSettings.MODEL_DEEPSEEK_CHAT,
            temperature = prefs[Keys.temperature] ?: 0.7,
            readOnly = prefs[Keys.readOnly] ?: false
        )
    }

    suspend fun saveApiKey(apiKey: String) {
        val trimmed = apiKey.trim()
        context.aiDataStore.edit { prefs ->
            if (trimmed.isEmpty()) {
                prefs.remove(Keys.apiKey)
            } else {
                prefs[Keys.apiKey] = secretStore.encrypt(trimmed)
            }
        }
    }

    suspend fun saveModel(model: String) {
        context.aiDataStore.edit { prefs -> prefs[Keys.model] = model }
    }

    suspend fun saveTemperature(temperature: Double) {
        context.aiDataStore.edit { prefs -> prefs[Keys.temperature] = temperature }
    }

    suspend fun saveReadOnly(readOnly: Boolean) {
        context.aiDataStore.edit { prefs -> prefs[Keys.readOnly] = readOnly }
    }
}
