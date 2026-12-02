package com.example.dailyplanner.ui.settings

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.dailyplanner.ui.AppUiState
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

    val currentMessage = state.message
    LaunchedEffect(currentMessage) {
        if (currentMessage == null) return@LaunchedEffect
        snackbarHostState.showSnackbar(currentMessage.text)
        onDismissMessage()
    }

    val exportLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.CreateDocument("application/sql")
    ) { uri: Uri? ->
        if (uri != null) {
            onExport(context, uri)
        }
    }

    val importLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri != null) {
            onImport(context, uri)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Base900)
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Text(
                text = "Database Settings",
                fontSize = 24.sp,
                fontWeight = FontWeight.Bold,
                color = Slate200
            )

            Spacer(modifier = Modifier.height(8.dp))

            Text(
                text = "Export or import your database (users, links, and notes tables) in standard SQL format.",
                fontSize = 14.sp,
                color = Slate400,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = 16.dp)
            )

            Spacer(modifier = Modifier.height(32.dp))

            Button(
                onClick = {
                    exportLauncher.launch("dailyplanner_backup.sql")
                },
                modifier = Modifier
                    .fillMaxWidth(0.8f)
                    .height(50.dp),
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Brand)
            ) {
                Text(
                    text = "Export SQL Backup",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Slate200
                )
            }

            Spacer(modifier = Modifier.height(16.dp))

            Button(
                onClick = {
                    importLauncher.launch(arrayOf("*/*"))
                },
                modifier = Modifier
                    .fillMaxWidth(0.8f)
                    .height(50.dp),
                shape = RoundedCornerShape(8.dp),
                colors = ButtonDefaults.buttonColors(containerColor = Base800)
            ) {
                Text(
                    text = "Import SQL Backup",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = Slate200
                )
            }
        }

        SnackbarHost(
            hostState = snackbarHostState,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(16.dp)
        )
    }
}
