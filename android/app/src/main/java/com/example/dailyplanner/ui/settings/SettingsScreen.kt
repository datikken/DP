package com.example.dailyplanner.ui.settings

import android.content.Context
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.dailyplanner.ai.AiSettings
import com.example.dailyplanner.ui.AppUiState
import com.example.dailyplanner.ui.ai.AiViewModel
import com.example.dailyplanner.ui.theme.Base800
import com.example.dailyplanner.ui.theme.Base900
import com.example.dailyplanner.ui.theme.Brand
import com.example.dailyplanner.ui.theme.Slate200
import com.example.dailyplanner.ui.theme.Slate400

@Composable
fun SettingsScreen(
    state: AppUiState,
    onExport: (Context, Uri) -> Unit,
    onImport: (Context, Uri) -> Unit,
    onDismissMessage: () -> Unit
) {
    val context = LocalContext.current
    val snackbarHostState = remember { SnackbarHostState() }

    val aiViewModel: AiViewModel = viewModel()
    val aiState by aiViewModel.state.collectAsStateWithLifecycle()
    val aiSettings = aiState.settings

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
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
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

            SectionTitle("Database")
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
                Text("Export SQL Backup", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Slate200)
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
            Text("Save API key", color = Slate200)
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
