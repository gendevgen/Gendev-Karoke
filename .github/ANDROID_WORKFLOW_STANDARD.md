# Standar Wajib GitHub Actions Workflow — EXE & APK (Anti-Error)

Aturan ini wajib dipatuhi pada `.github/workflows/build-exe-apk.yml`, `electron-builder.json`, dan konfigurasi Gradle Android:

1. **Izin Workflow**:
   - Wajib `permissions: contents: write` di level atas workflow agar dapat membuat tag dan mengunggah semua aset EXE & APK ke GitHub Releases.

2. **Setup JDK & Android SDK (tanpa action pihak ketiga yang rentan crash)**:
   - Wajib gunakan **JDK 21** (`actions/setup-java@v4`, `distribution: 'temurin'`, `java-version: '21'`). Dilarang JDK 17.
   - Dilarang `android-actions/setup-android@v3`.
   - Gunakan Android SDK bawaan `ubuntu-latest` (`/usr/local/lib/android/sdk`), tulis hash lisensi resmi langsung ke `$ANDROID_HOME/licenses/android-sdk-license`, jalankan `yes | sdkmanager --licenses > /dev/null 2>&1 || true`, dan tulis `sdk.dir=$SDK_ROOT` ke `android/local.properties`.

3. **Setup Gradle CLI (tanpa `./gradlew`)**:
   - Dilarang memanggil `./gradlew`.
   - Wajib gunakan `gradle/actions/setup-gradle@v4` dengan `gradle-version` yang sama persis dengan `android/gradle/wrapper/gradle-wrapper.properties`, lalu jalankan semua task memakai `gradle <task> --no-daemon`.

4. **Robolectric Anti-Rate-Limit (HTTP 429)**:
   - Di `app/build.gradle` / `app/build.gradle.kts`, di dalam `testOptions { unitTests { all { ... } } }`, wajib arahkan `robolectric.dependency.repo.url` ke `https://maven-central.storage-download.googleapis.com/maven2`.

5. **Signing Otomatis untuk APK & EXE (Secrets atau Fallback)**:
   - **Android APK**: Periksa `debug.keystore` dan secret (`SIGNING_KEYSTORE_BASE64`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_PASSWORD`). Jika secret belum diisi, buat keystore fallback `my-upload-key.jks` otomatis via `keytool -genkeypair` agar `assembleRelease` tetap sukses.
   - **Windows EXE**: Periksa secret `WIN_CSC_LINK` & `WIN_CSC_KEY_PASSWORD`. Jika belum diisi, otomatis set `CSC_IDENTITY_AUTO_DISCOVERY=false` agar build EXE Release/Debug tetap sukses tanpa gagal karena sertifikat kosong.

6. **Windows EXE Anti-Error (`electron-builder`)**:
   - Wajib gunakan `shell: bash` (bukan PowerShell) saat menjalankan `electron-builder` agar argumen `-c.win.artifactName=...` tidak terpotong token `.`.
   - Wajib set `npmRebuild: false` di `electron-builder.json` dan teruskan `-c.electronVersion="<versi>"` yang dibaca dari `node_modules/electron/package.json`.
   - Gunakan `--legacy-peer-deps --no-audit --no-fund` saat instalasi CI.

7. **Publikasi Otomatis ke GitHub Releases (EXE + APK, Debug & Release + SHA-256)**:
   - Dilarang membatasi release hanya pada `refs/tags/v*`.
   - `softprops/action-gh-release@v2` wajib berjalan pada `push` (`main`/`master`/`v*`) maupun `workflow_dispatch`.
   - Lampirkan semua file **EXE Release**, **EXE Debug**, **APK Release**, **APK Debug**, beserta checksum **`.sha256`** masing-masing ke Workflow Artifacts (`actions/upload-artifact@v4`) dan GitHub Releases.
