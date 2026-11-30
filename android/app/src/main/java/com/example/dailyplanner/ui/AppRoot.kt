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
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.dailyplanner.ui.auth.AuthScreen
import com.example.dailyplanner.ui.links.LinksScreen
import com.example.dailyplanner.ui.notes.NotesScreen
import com.example.dailyplanner.ui.theme.Base700
import com.example.dailyplanner.ui.theme.Base800
import com.example.dailyplanner.ui.theme.Base900
import com.example.dailyplanner.ui.theme.Brand
import com.example.dailyplanner.ui.theme.BrandLight
import com.example.dailyplanner.ui.theme.Slate400

/**
 * Root of the app. Routes between the sign-in screen and the links screen based
 * on the remembered session, mirroring the original "landing page" logic.
 */
@Composable
fun AppRoot(viewModel: AppViewModel) {
    val state by viewModel.state.collectAsStateWithLifecycle()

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
                WorkspaceModeBar(
                    mode = state.workspaceMode,
                    onModeChange = viewModel::setWorkspaceMode
                )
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
                            onCreate = viewModel::openCreateNote,
                            onEdit = viewModel::openEditNote,
                            onDelete = viewModel::deleteNote,
                            onSearchQueryChange = viewModel::setNoteSearchQuery,
                            onUpdateEditor = viewModel::updateNoteEditor,
                            onSubmitEditor = viewModel::submitNoteEditor,
                            onCloseEditor = viewModel::closeNoteEditor
                        )
                    }
                }
            }
        }
    }
}

/** The Links / Notes switcher shown above the workspace. */
@Composable
private fun WorkspaceModeBar(mode: WorkspaceMode, onModeChange: (WorkspaceMode) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(Base800),
        horizontalArrangement = Arrangement.Center
    ) {
        // Filled style marks the active mode; the other stays muted.
        ModeTab(
            label = "Links",
            selected = mode == WorkspaceMode.LINKS,
            modifier = Modifier.weight(1f),
            onClick = { onModeChange(WorkspaceMode.LINKS) }
        )
        ModeTab(
            label = "Notes",
            selected = mode == WorkspaceMode.NOTES,
            modifier = Modifier.weight(1f),
            onClick = { onModeChange(WorkspaceMode.NOTES) }
        )
    }
    HorizontalDivider(color = Base700)
}

@Composable
private fun ModeTab(
    label: String,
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
        Text(
            text = label,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (selected) BrandLight else Slate400,
            modifier = Modifier.padding(vertical = 12.dp)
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


