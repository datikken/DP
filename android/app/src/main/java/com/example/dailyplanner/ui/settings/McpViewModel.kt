package com.example.dailyplanner.ui.settings

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.dailyplanner.ai.McpServerConfig
import com.example.dailyplanner.ai.McpSettingsStore
import com.example.dailyplanner.ai.testMcpConnection
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

/** Screen state for the MCP servers settings section. */
data class McpUiState(
    val servers: List<McpServerConfig> = emptyList(),
    /** Server id currently being tested, or null when idle. */
    val testingId: String? = null,
    val message: String? = null,
    val messageIsError: Boolean = false
)

class McpViewModel(app: Application) : AndroidViewModel(app) {

    private val store = McpSettingsStore(app)

    private val _state = MutableStateFlow(McpUiState())
    val state: StateFlow<McpUiState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            store.servers().collect { servers ->
                _state.update { it.copy(servers = servers) }
            }
        }
    }

    /** Adds or updates a server (identified by its id, or generates one). */
    fun save(server: McpServerConfig) {
        viewModelScope.launch {
            val normalized = if (server.id.isBlank()) {
                server.copy(id = UUID.randomUUID().toString())
            } else {
                server
            }
            val current = _state.value.servers
            val updated = if (current.any { it.id == normalized.id }) {
                current.map { if (it.id == normalized.id) normalized else it }
            } else {
                current + normalized
            }
            store.saveServers(updated)
            _state.update {
                it.copy(message = "Saved \"${normalized.name}\".", messageIsError = false)
            }
        }
    }

    fun delete(id: String) {
        viewModelScope.launch {
            store.saveServers(_state.value.servers.filter { it.id != id })
        }
    }

    fun toggleEnabled(server: McpServerConfig) {
        save(server.copy(enabled = !server.enabled))
    }

    /** Connects to a server with a throwaway connection and reports its tools. */
    fun test(server: McpServerConfig) {
        if (_state.value.testingId != null) return
        val key = server.id.ifBlank { "new" }
        viewModelScope.launch {
            _state.update { it.copy(testingId = key, message = null) }
            val result = testMcpConnection(server)
            _state.update {
                result.fold(
                    onSuccess = { outcome ->
                        val label = outcome.serverName?.let { name ->
                            " ($name${outcome.serverVersion?.let { " $it" } ?: ""})"
                        } ?: ""
                        it.copy(
                            testingId = null,
                            message = "Connected$label: ${outcome.tools.size} tool(s).",
                            messageIsError = false
                        )
                    },
                    onFailure = { error ->
                        it.copy(
                            testingId = null,
                            message = error.message ?: "Connection failed.",
                            messageIsError = true
                        )
                    }
                )
            }
        }
    }

    fun dismissMessage() {
        _state.update { it.copy(message = null) }
    }
}
