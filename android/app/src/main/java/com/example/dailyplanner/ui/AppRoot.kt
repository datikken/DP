package com.example.dailyplanner.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.dailyplanner.data.Note
import com.example.dailyplanner.ui.ai.AiScreen
import com.example.dailyplanner.ui.auth.AuthScreen
import com.example.dailyplanner.ui.links.LinksScreen
import com.example.dailyplanner.ui.notes.ConfirmDeleteNoteDialog
import com.example.dailyplanner.ui.notes.NotesScreen
import com.example.dailyplanner.ui.settings.SettingsScreen
import com.example.dailyplanner.ui.theme.Base600
import com.example.dailyplanner.ui.theme.Base700
import com.example.dailyplanner.ui.theme.Base800
import com.example.dailyplanner.ui.theme.Base900
import com.example.dailyplanner.ui.theme.Brand
import com.example.dailyplanner.ui.theme.BrandLight
import com.example.dailyplanner.ui.theme.OnBrand
import com.example.dailyplanner.ui.theme.RedError
import com.example.dailyplanner.ui.theme.Slate300
import com.example.dailyplanner.ui.theme.Slate400

/**
 * Root of the app. Routes between the sign-in screen and the links screen based
 * on the remembered session, mirroring the original "landing page" logic.
 */
@Composable
fun AppRoot(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    var pendingDeleteNote by remember { mutableStateOf<Note?>(null) }

    // The activity draws edge-to-edge, so content would otherwise run under the
    // status bar (top) and side system bars. Pad only the TOP and HORIZONTAL
    // insets — the bottom (navigation bar) inset is intentionally left out so
    // the mobile layout uses the full height down to the bottom edge. The
    // activity uses android:windowSoftInputMode="adjustResize", so the on-screen
    // keyboard still pushes content up at the window level.
    // `consumeWindowInsets` stops children from re-applying the same padding.
    val appInsets = WindowInsets.safeDrawing
        .only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)
    Box(
        Modifier
            .fillMaxSize()
            .background(Base900)
            .windowInsetsPadding(appInsets)
            .consumeWindowInsets(appInsets)
    ) {
        when {
            !state.sessionLoaded -> Unit // brief splash while the session loads

            state.session == null -> AuthScreen(
                mode = state.authMode,
                busy = state.authBusy,
                message = state.authMessage,
                messageIsError = state.authMessageIsError,
                onModeChange = viewModel::setAuthMode,
                onSubmit = viewModel::submitAuth
            )

            else -> Column(Modifier.fillMaxSize()) {
                if (state.workspaceMode != WorkspaceMode.AI) {
                    AppTopBar(
                        state = state,
                        refreshingAll = state.refreshingAll,
                        onCreateLink = viewModel::openCreate,
                        onCreateNote = viewModel::createNewNote,
                        onRefreshAll = viewModel::refreshAll,
                        onDeleteNote = { pendingDeleteNote = it }
                    )
                    HorizontalDivider(color = Base700)
                }
                Box(Modifier.weight(1f)) {
                    when (state.workspaceMode) {
                        WorkspaceMode.LINKS -> LinksScreen(
                            state = state,
                            onSelect = viewModel::selectLink,
                            onCreate = viewModel::openCreate,
                            onEdit = viewModel::openEdit,
                            onDelete = viewModel::deleteLink,
                            onCheck = viewModel::checkLink,
                            onRefreshAll = viewModel::refreshAll,
                            onTogglePin = viewModel::togglePin,
                            onReorder = viewModel::persistOrder,
                            onSearchQueryChange = viewModel::setSearchQuery,
                            onLogout = viewModel::logout,
                            onDismissMessage = viewModel::dismissMessage,
                            onOpenExternal = viewModel::openExternal,
                            onUpdateEditor = viewModel::updateEditor,
                            onSubmitEditor = viewModel::submitEditor,
                            onCloseEditor = viewModel::closeEditor
                        )

                        WorkspaceMode.NOTES -> NotesScreen(
                            state = state,
                            onSelect = viewModel::selectNote,
                            onUpdateNote = viewModel::updateNote,
                            onDelete = viewModel::deleteNote,
                            onSearchQueryChange = viewModel::setNoteSearchQuery,
                            onAskAi = viewModel::askAiAboutNote,
                            onNoteScrollConsumed = viewModel::clearNoteScrollTarget
                        )

                        WorkspaceMode.AI -> AiScreen(
                            userId = state.session?.userId,
                            onOpenSettings = { viewModel.setWorkspaceMode(WorkspaceMode.SETTINGS) },
                            noteLaunch = state.aiNoteLaunch,
                            onNoteLaunchConsumed = viewModel::clearAiNoteLaunch
                        )

                        WorkspaceMode.SETTINGS -> SettingsScreen(
                            state = state,
                            onSync = viewModel::sync,
                            onExport = viewModel::exportDatabase,
                            onImport = viewModel::importDatabase,
                            onDismissMessage = viewModel::dismissMessage
                        )
                    }
                }
                WorkspaceModeBar(
                    mode = state.workspaceMode,
                    onModeChange = viewModel::setWorkspaceMode,
                    modifier = Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom))
                )
            }
        }

        pendingDeleteNote?.let { note ->
            ConfirmDeleteNoteDialog(
                note = note,
                onConfirm = {
                    viewModel.deleteNote(note)
                    pendingDeleteNote = null
                },
                onDismiss = { pendingDeleteNote = null }
            )
        }
    }
}

/** Global top bar showing "DailyPlanner" and contextual action buttons on every screen. */
@Composable
private fun AppTopBar(
    state: AppUiState,
    refreshingAll: Boolean,
    onCreateLink: () -> Unit,
    onCreateNote: () -> Unit,
    onRefreshAll: () -> Unit,
    onDeleteNote: (Note) -> Unit
) {
    val workspaceMode = state.workspaceMode
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Base800)
            .padding(horizontal = 16.dp, vertical = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(
            text = "DailyPlanner",
            fontSize = 20.sp,
            fontWeight = FontWeight.ExtraBold,
            color = BrandLight
        )

        Row(verticalAlignment = Alignment.CenterVertically) {
            when (workspaceMode) {
                WorkspaceMode.LINKS -> {
                    // Re-check all
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(Base600)
                            .clickable(enabled = !refreshingAll, onClick = onRefreshAll),
                        contentAlignment = Alignment.Center
                    ) {
                        if (refreshingAll) {
                            CircularProgressIndicator(
                                color = Brand,
                                strokeWidth = 2.dp,
                                modifier = Modifier.size(16.dp)
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Filled.Refresh,
                                contentDescription = "Re-check all links",
                                tint = Slate300,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }

                    // New link (+)
                    Box(
                        modifier = Modifier
                            .padding(start = 8.dp)
                            .size(34.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(Brand)
                            .clickable(onClick = onCreateLink),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Add,
                            contentDescription = "New",
                            tint = OnBrand,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }

                WorkspaceMode.NOTES -> {
                    // New note (+)
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(Brand)
                            .clickable(onClick = onCreateNote),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Add,
                            contentDescription = "New",
                            tint = OnBrand,
                            modifier = Modifier.size(18.dp)
                        )
                    }

                    // Red delete button (only when a note is selected)
                    if (state.selectedNote != null) {
                        Box(
                            modifier = Modifier
                                .padding(start = 8.dp)
                                .size(34.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(RedError.copy(alpha = 0.2f))
                                .clickable {
                                    state.selectedNote?.let(onDeleteNote)
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Delete,
                                contentDescription = "Delete note",
                                tint = RedError,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }
                }

                WorkspaceMode.SETTINGS, WorkspaceMode.AI -> {
                    // No actions needed here: Settings has none, and the AI
                    // workspace renders its own header (this top bar is hidden
                    // for AI mode anyway).
                }
            }
        }
    }
}

/** The Links / Notes / Settings icon bar shown at the bottom of the workspace. */
@Composable
private fun WorkspaceModeBar(
    mode: WorkspaceMode,
    onModeChange: (WorkspaceMode) -> Unit,
    modifier: Modifier = Modifier
) {
    Column(modifier = modifier) {
        HorizontalDivider(color = Base700)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(Base800),
            horizontalArrangement = Arrangement.Center
        ) {
            IconTab(
                imageVector = Icons.Default.AttachFile,
                contentDescription = "Links",
                selected = mode == WorkspaceMode.LINKS,
                modifier = Modifier.weight(1f),
                onClick = { onModeChange(WorkspaceMode.LINKS) }
            )
            IconTab(
                imageVector = Icons.Default.Description,
                contentDescription = "Notes",
                selected = mode == WorkspaceMode.NOTES,
                modifier = Modifier.weight(1f),
                onClick = { onModeChange(WorkspaceMode.NOTES) }
            )
            IconTab(
                imageVector = Icons.Default.AutoAwesome,
                contentDescription = "AI",
                selected = mode == WorkspaceMode.AI,
                modifier = Modifier.weight(1f),
                onClick = { onModeChange(WorkspaceMode.AI) }
            )
            IconTab(
                imageVector = Icons.Default.Settings,
                contentDescription = "Settings",
                selected = mode == WorkspaceMode.SETTINGS,
                modifier = Modifier.weight(1f),
                onClick = { onModeChange(WorkspaceMode.SETTINGS) }
            )
        }
    }
}

@Composable
private fun IconTab(
    imageVector: ImageVector,
    contentDescription: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    Box(
        modifier = modifier
            .clickable(onClick = onClick)
            .background(if (selected) Brand.copy(alpha = 0.15f) else Color.Transparent)
            .height(48.dp),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            imageVector = imageVector,
            contentDescription = contentDescription,
            tint = if (selected) BrandLight else Slate400,
            modifier = Modifier.size(24.dp)
        )
        if (selected) {
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(2.dp)
                    .background(Brand)
            )
        }
    }
}
