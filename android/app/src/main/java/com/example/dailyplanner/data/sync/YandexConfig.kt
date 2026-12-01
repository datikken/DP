package com.example.dailyplanner.data.sync

/**
 * Central configuration for the Yandex OAuth + Disk integration.
 *
 * SETUP:
 *  1. Create an app at https://oauth.yandex.ru/client/new
 *  2. Enable the "Access to app folder on Disk" permission (cloud_api:disk.app_folder)
 *  3. Set the Callback URI to `dailyplanner://oauth`
 *  4. Paste the Client ID into [CLIENT_ID] below
 */
object YandexConfig {

    /** TODO: replace with your real Client ID from the Yandex OAuth console. */
    const val CLIENT_ID = "YOUR_CLIENT_ID"

    /** Must match the Callback URI registered for the app. */
    const val REDIRECT_URI = "dailyplanner://oauth"

    /** Grants access only to the app's own folder on Yandex Disk. */
    const val SCOPE = "cloud_api:disk.app_folder"

    /** Name of the snapshot file inside the app folder. */
    const val BACKUP_FILE = "dailyplanner-backup.json"

    const val AUTH_ENDPOINT = "https://oauth.yandex.ru/authorize"
    const val DISK_API = "https://cloud-api.yandex.net/v1/disk"
}
