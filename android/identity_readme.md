# DailyPlanner — Android Signing Identity

This document explains what your Android **signing identity** is, how to move it
between machines, and how to keep it safe.

> ⚠️ **This file contains secrets. Do NOT commit it to git.**
> It is listed in `.gitignore` along with the keystore and `keystore.properties`.

---

## 1. What is the signing identity?

Your identity is **two files** that must always travel together:

| File | What it holds |
|---|---|
| `dailyplanner-release.jks` | The actual signing key — private key + certificate, alias `dailyplanner` |
| `keystore.properties` | The credentials Gradle reads: `storePassword`, `keyAlias`, `keyPassword`, and the file reference |

Both live in the `android/` folder of the project and are ignored by git.

### Current credentials

```properties
storeFile=dailyplanner-release.jks
storePassword=dailyplanner2026
keyAlias=dailyplanner
keyPassword=dailyplanner2026
```

### Key facts (this machine's key)

| Property | Value |
|---|---|
| Keystore type | PKCS12 |
| Key algorithm | RSA 2048 |
| Signature algorithm | SHA384withRSA |
| Certificate subject | `CN=DailyPlanner, OU=DP Project, O=DP, C=RU` |
| Validity | 10,000 days (created 2026-12-01, expires 2054-04-18) |
| SHA-1 fingerprint | `89:79:F1:53:A7:B4:2E:44:2D:FB:A9:1E:29:EA:92:D8:A7:CE:FB:E7` |
| **SHA-256 fingerprint** | `8F:9E:49:5E:AA:3F:D5:77:24:49:E2:01:8C:AE:2E:7B:92:74:80:8A:47:64:C2:8A:15:20:FB:C4:33:1D:DF:47:34` |
| Application ID (package) | `com.dailyplanner.app` |

> The **SHA-256 fingerprint is the identity check** — every machine must produce
> the same fingerprint, or the app is a *different* developer.

---

## 2. How to move it to another machine

1. **Copy these two files** from this machine:
   - `android/dailyplanner-release.jks`
   - `android/keystore.properties`

2. **Place them in the same location** on the new machine:
   - `<project>/android/dailyplanner-release.jks`
   - `<project>/android/keystore.properties`

   It works because `keystore.properties` uses a **relative** path
   (`storeFile=dailyplanner-release.jks`) that Gradle resolves against the
   project root — as long as both files sit in `android/`, the path is valid on
   any machine. (You may also put the `.jks` elsewhere and change `storeFile` to
   an absolute path, but keeping them together is simplest.)

3. **Create a machine-specific `android/local.properties`** on the new machine:

   ```properties
   sdk.dir=/path/to/your/Android/Sdk
   ```

   This points to the new machine's SDK and is *not* part of your identity
   (also gitignored).

4. **Build as usual:**

   ```bash
   ./gradlew assembleRelease
   ```

---

## 3. Safe transfer methods (pick one)

- **USB stick / external drive** (encrypted if possible)
- **`scp` / `rsync` over SSH** to the other machine
- **Encrypted archive**, then transfer the archive:

  ```bash
  7z a -p identity.7z dailyplanner-release.jks keystore.properties
  ```

- **Password manager** — attach the `.jks` as a file and save the passwords in
  the note
- A private, encrypted cloud folder

### Never

- commit `.jks`, `keystore.properties`, or this file to git
- email the `.jks` or passwords in plaintext
- paste the keystore or passwords into chat/shared documents

---

## 4. Verify the transfer

On the new machine, from `android/`:

```bash
keytool -list -v -keystore dailyplanner-release.jks -storepass dailyplanner2026
```

Compare the **SHA-256** fingerprint against the value in section 1. If it
matches, builds on the new machine are signed by the *same* identity and can
update the same installed app.

You can also verify a built APK:

```bash
apksigner verify --print-certs app/build/outputs/apk/release/app-release.apk
```

---

## 5. Backups

Keep **at least two** safe copies of `dailyplanner-release.jks` (and a record of
`keystore.properties`). If you lose the `.jks`, you can **never** update the
published app under this identity — Android and the Play Store require the same
key forever.

---

## 6. Why this matters

Android refuses to install an update signed with a different key over an
existing install ("app conflicts with another package"). Keeping one keystore
across all machines is what lets you ship updates to the same users without
uninstalling first.
