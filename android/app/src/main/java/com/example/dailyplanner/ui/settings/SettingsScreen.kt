package com.example.dailyplanner.ui.settings

import android.content.Context
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.dailyplanner.ai.AiSettings
import com.example.dailyplanner.ai.McpServerConfig
import com.example.dailyplanner.ui.AppUiState
import com.example.dailyplanner.ui.ai.AiViewModel
import com.example.dailyplanner.ui.theme.Base800
import com.example.dailyplanner.ui.theme.Base900
import com.example.dailyplanner.ui.theme.Brand
import com.example.dailyplanner.ui.theme.OnBrand
import com.example.dailyplanner.ui.theme.Slate200
import com.example.dailyplanner.ui.theme.Slate400
import com.example.dailyplanner.ui.theme.themedVerticalScrollbar

@Composable
fun SettingsScreen(
    state: AppUiState,
    onSync: (Context, String) -> Unit,
    onExport: (Context, Uri) -> Unit,
    onImport: (Context, Uri) -> Unit,
    onDismissMessage: () -> Unit
) {
    val context = LocalContext.current
    val snackbarHostState = remember { SnackbarHostState() }

    val aiViewModel: AiViewModel = viewModel()
    val aiState by aiViewModel.state.collectAsStateWithLifecycle()
    val aiSettings = aiState.settings

    val mcpViewModel: McpViewModel = viewModel()
    val mcpState by mcpViewModel.state.collectAsStateWithLifecycle()

    val currentMessage = state.message
    LaunchedEffect(currentMessage) {
        if (currentMessage == null) return@LaunchedEffect
        snackbarHostState.showSnackbar(currentMessage.text)
        onDismissMessage()
    }

    val exportLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("application/sql")
    ) { uri: Uri? ->
        if (uri != null) onExport(context, uri)
    }

    val importLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) onImport(context, uri)
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Base900)
    ) {
        val scrollState = rememberScrollState()
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(scrollState)
                .themedVerticalScrollbar(scrollState)
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            SectionTitle("DeepSeek AI")
            Spacer(Modifier.height(4.dp))
            Text(
                text = "API key is required; the rest are optional.",
                fontSize = 13.sp,
                color = Slate400,
                textAlign = TextAlign.Center
            )
            Spacer(Modifier.height(16.dp))

            DeepSeekAiSection(
                settings = aiSettings,
                onSaveApiKey = aiViewModel::setApiKey,
                onSelectModel = aiViewModel::setModel,
                onSetTemperature = aiViewModel::setTemperature,
                onSetReadOnly = aiViewModel::setReadOnly
            )

            Spacer(Modifier.height(32.dp))

            SectionTitle("MCP servers")
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Connect Model Context Protocol servers to give the assistant extra tools.",
                fontSize = 13.sp,
                color = Slate400,
                textAlign = TextAlign.Center
            )
            Spacer(Modifier.height(16.dp))

            McpServersSection(
                state = mcpState,
                onSave = mcpViewModel::save,
                onDelete = mcpViewModel::delete,
                onToggleEnabled = mcpViewModel::toggleEnabled,
                onTest = mcpViewModel::test
            )

            Spacer(Modifier.height(32.dp))

            SectionTitle("Database")
            var pairing by remember { mutableStateOf(false) }
            var code by remember { mutableStateOf("") }
            var scanMessage by remember { mutableStateOf("") }
            val scanner = rememberLauncherForActivityResult(ScanContract()) { result ->
                pairing = true
                val scanned = result.contents.orEmpty()
                val prefix = "dailyplanner:sync:1:"
                val payload = scanned.removePrefix(prefix)
                val valid = scanned.startsWith(prefix) &&
                    payload.matches(Regex("""(?:[0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]{1,5}:[A-Za-z0-9_-]{22}"""))
                code = if (valid) payload else ""
                scanMessage = when {
                    valid -> "Scanned ${payload.substringBefore(':')}. Confirm this is your computer."
                    scanned.isEmpty() -> "Scan cancelled. Allow camera access or enter the code manually."
                    else -> "Not a DailyPlanner sync QR code."
                }
            }
            val scanQr = {
                scanner.launch(ScanOptions()
                    .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                    .setBeepEnabled(false)
                    .setPrompt("Scan the QR code on your own computer"))
            }
            Button(onClick = scanQr, enabled = !state.syncing) {
                Text(if (state.syncing) "Syncing…" else "Sync")
            }
            TextButton(enabled = !state.syncing, onClick = {
                code = ""
                scanMessage = ""
                pairing = true
            }) { Text("Enter code manually") }
            if (pairing) {
                androidx.compose.material3.AlertDialog(
                    onDismissRequest = { pairing = false; code = "" },
                    title = { Text("Sync links and notes") },
                    text = {
                        Column {
                            Text("On the same Wi-Fi, open Settings → Sync on desktop with the same username. Newer edits win; desktop wins ties. Deleted items may return.")
                            Button(onClick = scanQr) { Text("Scan again") }
                            if (scanMessage.isNotEmpty()) Text(scanMessage)
                            OutlinedTextField(value = code, onValueChange = { code = it; scanMessage = "" },
                                singleLine = true, label = { Text("Desktop code") })
                        }
                    },
                    confirmButton = {
                        TextButton(enabled = code.isNotBlank(), onClick = {
                            onSync(context.applicationContext, code)
                            pairing = false
                            code = ""
                        }) { Text("Sync") }
                    },
                    dismissButton = {
                        TextButton(onClick = { pairing = false; code = "" }) { Text("Cancel") }
                    }
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Export or import your database (users, links, and notes) in standard SQL format.",
                fontSize = 13.sp,
                color = Slate400,
                textAlign = TextAlign.Center
            )
            Spacer(Modifier.height(16.dp))

            Button(
                onClick = { exportLauncher.launch("dailyplanner_backup.sql") },
                modifier = Modifier
                    .fillMaxWidth(0.8f)
                    .height(50.dp),
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Brand)
            ) {
                Text("Export SQL Backup", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = OnBrand)
            }

            Spacer(Modifier.height(16.dp))

            Button(
                onClick = { importLauncher.launch(arrayOf("*/*")) },
                modifier = Modifier
                    .fillMaxWidth(0.8f)
                    .height(50.dp),
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Base800)
            ) {
                Text("Import SQL Backup", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Slate200)
            }

            Spacer(Modifier.height(24.dp))
        }

        SnackbarHost(
            hostState = snackbarHostState,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(16.dp)
        )
    }
}

@Composable
private fun SectionTitle(title: String) {
    Text(
        text = title,
        fontSize = 20.sp,
        fontWeight = FontWeight.Bold,
        color = Slate200
    )
}

@Composable
private fun DeepSeekAiSection(
    settings: AiSettings,
    onSaveApiKey: (String) -> Unit,
    onSelectModel: (String) -> Unit,
    onSetTemperature: (Double) -> Unit,
    onSetReadOnly: (Boolean) -> Unit
) {
    var apiKey by remember(settings.apiKey) { mutableStateOf(settings.apiKey) }

    Column(Modifier.fillMaxWidth()) {
        // API key (required)
        OutlinedTextField(
            value = apiKey,
            onValueChange = { apiKey = it },
            label = { Text("API key") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            placeholder = { Text("sk-…") },
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))
        Button(
            onClick = { onSaveApiKey(apiKey) },
            enabled = apiKey.trim().isNotEmpty(),
            modifier = Modifier.fillMaxWidth().height(44.dp),
            shape = RoundedCornerShape(8.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Brand)
        ) {
            Text("Save API key", color = OnBrand)
        }

        Spacer(Modifier.height(20.dp))

        // Model (optional)
        Text("Model", fontSize = 14.sp, color = Slate200, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AiSettings.MODELS.forEach { model ->
                FilterChip(
                    selected = settings.model == model,
                    onClick = { onSelectModel(model) },
                    label = { Text(model) }
                )
            }
        }

        Spacer(Modifier.height(16.dp))

        // Read-only mode (optional)
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(Modifier.weight(1f)) {
                Text("Read-only mode", fontSize = 14.sp, color = Slate200)
                Text(
                    "The assistant can read but not create, edit, or delete.",
                    fontSize = 12.sp,
                    color = Slate400
                )
            }
            Spacer(Modifier.width(12.dp))
            Switch(
                checked = settings.readOnly,
                onCheckedChange = onSetReadOnly,
                colors = SwitchDefaults.colors(
                    checkedThumbColor = Slate200,
                    checkedTrackColor = Brand
                )
            )
        }

        Spacer(Modifier.height(16.dp))

        // Temperature (optional)
        Text(
            text = "Temperature: ${"%.1f".format(settings.temperature)}",
            fontSize = 14.sp,
            color = Slate200,
            fontWeight = FontWeight.SemiBold
        )
        Slider(
            value = settings.temperature.toFloat(),
            onValueChange = { onSetTemperature(it.toDouble()) },
            valueRange = 0f..1.5f
        )
    }
}

@Composable
private fun McpServersSection(
    state: McpUiState,
    onSave: (McpServerConfig) -> Unit,
    onDelete: (String) -> Unit,
    onToggleEnabled: (McpServerConfig) -> Unit,
    onTest: (McpServerConfig) -> Unit
) {
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var headers by remember { mutableStateOf("") }
    var readOnly by remember { mutableStateOf(false) }
    var editingId by remember { mutableStateOf<String?>(null) }

    fun buildServer(): McpServerConfig = McpServerConfig(
        id = editingId ?: "",
        name = name.trim(),
        url = url.trim(),
        headers = parseHeaderLines(headers),
        readOnly = readOnly,
        enabled = true
    )

    fun clearForm() {
        editingId = null
        name = ""
        url = ""
        headers = ""
        readOnly = false
    }

    Column(Modifier.fillMaxWidth()) {
        if (state.servers.isEmpty()) {
            Text("No MCP servers configured yet.", fontSize = 13.sp, color = Slate400)
        } else {
            state.servers.forEach { server ->
                McpServerRow(
                    server = server,
                    testing = state.testingId == server.id,
                    onToggleEnabled = { onToggleEnabled(server) },
                    onTest = { onTest(server) },
                    onEdit = {
                        editingId = server.id
                        name = server.name
                        url = server.url
                        headers = server.headers.entries.joinToString("\n") { "${it.key}: ${it.value}" }
                        readOnly = server.readOnly
                    },
                    onDelete = { onDelete(server.id) }
                )
                Spacer(Modifier.height(8.dp))
            }
        }

        Spacer(Modifier.height(12.dp))

        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            label = { Text("Name *") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = url,
            onValueChange = { url = it },
            label = { Text("URL *") },
            singleLine = true,
            placeholder = { Text("http://127.0.0.1:3000/mcp") },
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = headers,
            onValueChange = { headers = it },
            label = { Text("Headers (one per line: Name: value)") },
            placeholder = { Text("Authorization: Bearer …") },
            minLines = 2,
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(Modifier.height(12.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Column(Modifier.weight(1f)) {
                Text("Read-only tools", fontSize = 14.sp, color = Slate200)
                Text("Block these tools while read-only mode is on.", fontSize = 12.sp, color = Slate400)
            }
            Spacer(Modifier.width(12.dp))
            Switch(
                checked = readOnly,
                onCheckedChange = { readOnly = it },
                colors = SwitchDefaults.colors(checkedThumbColor = Slate200, checkedTrackColor = Brand)
            )
        }

        Spacer(Modifier.height(16.dp))

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = {
                    onSave(buildServer())
                    clearForm()
                },
                enabled = name.isNotBlank() && url.isNotBlank(),
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Brand)
            ) {
                Text(if (editingId == null) "Add server" else "Save server", color = OnBrand)
            }
            Button(
                onClick = { onTest(buildServer()) },
                enabled = name.isNotBlank() && url.isNotBlank(),
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Base800)
            ) {
                Text("Test", color = Slate200)
            }
            if (editingId != null) {
                Button(
                    onClick = { clearForm() },
                    shape = RoundedCornerShape(8.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Base800)
                ) {
                    Text("Cancel", color = Slate200)
                }
            }
        }

        state.message?.let { message ->
            Spacer(Modifier.height(12.dp))
            Text(
                text = message,
                fontSize = 13.sp,
                color = if (state.messageIsError) Color(0xFFF87171) else Color(0xFF82FB9C)
            )
        }
    }
}

@Composable
private fun McpServerRow(
    server: McpServerConfig,
    testing: Boolean,
    onToggleEnabled: () -> Unit,
    onTest: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit
) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(Base800, RoundedCornerShape(8.dp))
            .padding(12.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(server.name, fontSize = 14.sp, color = Slate200, fontWeight = FontWeight.SemiBold)
                Text(
                    "${server.url} · ${if (server.enabled) "enabled" else "disabled"} · ${if (server.readOnly) "read-only" else "writable"}",
                    fontSize = 12.sp,
                    color = Slate400
                )
            }
            Switch(
                checked = server.enabled,
                onCheckedChange = { onToggleEnabled() },
                colors = SwitchDefaults.colors(checkedThumbColor = Slate200, checkedTrackColor = Brand)
            )
        }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(onClick = onTest) { Text(if (testing) "Testing…" else "Test") }
            TextButton(onClick = onEdit) { Text("Edit") }
            TextButton(onClick = onDelete) { Text("Delete", color = Color(0xFFF87171)) }
        }
    }
}

private fun parseHeaderLines(text: String): Map<String, String> {
    val map = mutableMapOf<String, String>()
    text.lines().forEach { line ->
        val idx = line.indexOf(':')
        if (idx > 0) {
            val key = line.substring(0, idx).trim()
            val value = line.substring(idx + 1).trim()
            if (key.isNotEmpty() && value.isNotEmpty()) map[key] = value
        }
    }
    return map
}
