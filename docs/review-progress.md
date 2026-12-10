# Review Progres & Rencana Kerja Frontend (`App-Tennis-Vision`)

Tanggal review: **10 Desember 2026**  
Snapshot branch: `development` (commit `34b1782`)  
Pasangan backend: `AI-Tennis-Vision` (`VITE_API_URL=http://127.0.0.1:8080/api/`)

Dokumen ini mencatat hasil audit implementasi frontend saat ini, temuan uji integrasi upload video (`test-up-01.mp4`), serta daftar pekerjaan terurut agar mudah dilanjutkan.

---

## 1. Status Implementasi Saat Ini

| Area | File Utama | Status | Catatan |
| --- | --- | --- | --- |
| Layout & Navigasi | [src/layouts/app.tsx](../src/layouts/app.tsx), [src/App.tsx](../src/App.tsx) | **Selesai (UI)** | Viewport mobile-first (`max-w-md`), pemblokir desktop (>640px), bottom nav 4 tab, lazy routes |
| API Client & Preferensi | [src/lib/api-client.ts](../src/lib/api-client.ts), [src/lib/api/video-upload.ts](../src/lib/api/video-upload.ts), [src/lib/api/live-stream.ts](../src/lib/api/live-stream.ts), [src/lib/detection-preferences.ts](../src/lib/detection-preferences.ts) | **Siap dipakai** | Endpoint jobs, results, sample, WebSocket live, kalibrasi, serta `gameMode` di `localStorage` |
| Analysis — Upload Video | [src/pages/analysis.tsx](../src/pages/analysis.tsx) | **Terintegrasi (sebagian)** | Sudah memakai `POST /analysis/jobs`, polling `GET /jobs/{id}`, fallback `GET /result/{id}`, dan menampilkan `warnings`; **belum ada input kalibrasi 4 titik manual** |
| Analysis — Kamera Live | [src/pages/analysis.tsx](../src/pages/analysis.tsx) | **Terintegrasi (dasar)** | `getUserMedia` + WebSocket JPEG (`/live/ws`) + tap 4 sudut kalibrasi (`/live/calibrate`) + jumlah sesi; **belum ada overlay lintasan di video** & RTSP belum didukung |
| Settings | [src/pages/settings.tsx](../src/pages/settings.tsx) | **Sebagian** | Pilihan mode lapangan `Tunggal`/`Ganda` sudah persisten ke upload; toggle sensitivitas (30/60 FPS) dan lintasan bola masih state UI lokal |
| Home | [src/pages/home.tsx](../src/pages/home.tsx) | **Belum terhubung API** | 4 kartu metrik masih hardcoded (`2`, `12`, `120`, `12`) dan CTA `"Mulai analisis baru"` masih dikomentari |
| History | [src/pages/history.tsx](../src/pages/history.tsx) | **Belum terhubung API** | Daftar riwayat masih memakai `MOCK_HISTORY` dan tombol putar video masih memicu `alert(...)`, padahal fungsi `listVideoAnalysisResults()` sudah tersedia |

---

## 2. Hasil Pemeriksaan Build, Typecheck, dan Lint (10 Desember 2026)

| Perintah | Hasil | Keterangan |
| --- | --- | --- |
| `npm run typecheck` (`tsc -b`) | **Lulus** | Tidak ada error TypeScript |
| `npm run build` (`vite build`) | **Lulus** | Build produksi selesai dalam `1.92s` |
| `npm run lint` (`eslint . --max-warnings 0`) | **Gagal** | `0` error, `15` warning (seluruhnya di `src/components/ui/*`: 14 `react-refresh/only-export-components` dan 1 `react-hooks/set-state-in-effect` di [src/components/ui/carousel.tsx](../src/components/ui/carousel.tsx#L94)) |

---

## 3. Temuan Uji Upload Video (`test-up-01.mp4`) di UI

Saat menguji upload `test-up-01.mp4` dengan mode `Ganda`, UI menampilkan:
- `Bounce: 0`, `IN / OUT: Tidak diketahui`, `Kecepatan maks.: —`, `IN: Tidak diketahui`.
- `Proses 213.6 detik · 0.29 frame/detik`.
- Kotak `Catatan hasil` yang menjelaskan auto-kalibrasi portrait dilewati dan skor bounce di bawah ambang (`0.004 < 0.35`).

**Penilaian perilaku frontend:**
- **Sudah benar:** Frontend tidak menampilkan angka/keputusan palsu saat backend mengirim `null` (`Tidak diketahui` / `—`) dan sudah meneruskan peringatan dari `pipeline.warnings` dengan jelas.
- **Celah yang perlu dilengkapi di frontend:**
  1. **Kalibrasi manual pada mode Upload Video:** Backend (`POST /api/v1/analysis/jobs`) dan `createVideoFormData()` di [src/lib/api/video-upload.ts](../src/lib/api/video-upload.ts#L129-L131) sudah mendukung pengiriman `calibration_corners`, tetapi UI Upload di [src/pages/analysis.tsx](../src/pages/analysis.tsx) belum menyediakan pratinjau frame pertama untuk menandai 4 sudut lapangan. Akibatnya, jika auto-kalibrasi gagal atau video berbentuk portrait, pengguna tidak bisa melakukan kalibrasi manual seperti pada tab Kamera Live.
  2. **Transparansi waktu tunggu upload:** Pada CPU laptop, proses video 2 detik dapat memakan waktu >3 menit (`0.29 frame/detik`). Status progress & ETA sudah muncul, namun perlu tetap terjaga agar pengguna tidak mengira proses macet (misalnya tetap menampilkan informasi `frames_done/total_frames` dan memisahkan tombol batal/ganti dengan jelas).

---

## 4. Daftar Tugas & Prioritas Pengerjaan Frontend

### Prioritas Tinggi (P1 — Integrasi Penuh & Kelengkapan Alur)

- [ ] **FE-01 — Tambahkan kalibrasi 4 sudut opsional pada Upload Video**
  - **Target:** [src/pages/analysis.tsx](../src/pages/analysis.tsx)
  - **Detail:** Setelah file video dipilih, tampilkan pratinjau frame video (thumbnail/canvas frame awal) dengan interaksi tap 4 sudut lapangan (`kiri-jauh`, `kanan-jauh`, `kanan-dekat`, `kiri-dekat`) beserta tombol reset, lalu kirim koordinat piksel asli video ke `uploadVideoForAnalysis(..., { calibrationCorners })`. Jadikan kalibrasi bersifat opsional (jika tidak diisi, backend tetap menjalankan auto-kalibrasi).

- [ ] **FE-02 — Hubungkan halaman History ke data backend nyata**
  - **Target:** [src/pages/history.tsx](../src/pages/history.tsx)
  - **Detail:** Ganti `MOCK_HISTORY` pada tab `Upload Video` dengan `listVideoAnalysisResults()` dan `getVideoAnalysisResult()` dari [src/lib/api/video-upload.ts](../src/lib/api/video-upload.ts). Tangani kondisi loading, kosong, dan error API. Untuk tab `Kamera Live`, tampilkan daftar sesi dari `getLiveSessions()` atau keterangan jujur apabila riwayat rekaman sesi live belum disimpan permanen oleh backend. Hapus/ganti tombol `"Putar Video Analisis"` yang masih memanggil `alert(...)` dengan ringkasan detail pantulan & metadata pipeline (sesuai artefak yang benar-benar ada).

- [ ] **FE-03 — Hubungkan halaman Home ke statistik nyata**
  - **Target:** [src/pages/home.tsx](../src/pages/home.tsx)
  - **Detail:** Ambil ringkasan dari `listVideoAnalysisResults()` dan `getLiveSessions()` untuk mengisi 4 kartu metrik (jumlah sesi live aktif/tersimpan, jumlah video dianalisis, kecepatan maksimum tertinggi yang pernah tercatat, total pantulan IN/OUT). Aktifkan kembali kartu CTA `"Mulai analisis baru"` yang mengarah ke `/analysis`.

### Prioritas Menengah (P2 — Kualitas UI, Lint, & Kesiapan Deploy)

- [ ] **FE-04 — Perbaiki kegagalan `npm run lint` (`--max-warnings 0`)**
  - **Target:** [eslint.config.js](../eslint.config.js) atau komponen `src/components/ui/*`
  - **Detail:** Selesaikan 15 warning ESLint (`react-refresh/only-export-components` pada komponen `shadcn/ui` dan `react-hooks/set-state-in-effect` pada [src/components/ui/carousel.tsx](../src/components/ui/carousel.tsx#L94)) agar `npm run lint` lulus dengan exit code `0`.

- [ ] **FE-05 — Fungsikan preferensi Settings & overlay visual Kamera Live**
  - **Target:** [src/pages/settings.tsx](../src/pages/settings.tsx), [src/lib/detection-preferences.ts](../src/lib/detection-preferences.ts), [src/pages/analysis.tsx](../src/pages/analysis.tsx)
  - **Detail:** Persistensikan `showTrajectory` dan pengaturan frame rate/interval live ke `localStorage`. Gambar overlay titik bola / `recent_trajectory` di `<canvas>` atas pratinjau Kamera Live saat `showTrajectory` aktif, dan tampilkan status/pesan keputusan IN/OUT saat `telemetry.bounce_detected` bernilai `true`.

- [ ] **FE-06 — Siapkan konfigurasi `VITE_API_URL` produksi untuk Vercel**
  - **Target:** `.env.example` (baru) dan Environment Variables di Vercel
  - **Detail:** Buat `.env.example` berisi contoh `VITE_API_URL` agar jelas antara lokal (`http://127.0.0.1:8080/api/`) dan produksi (URL HTTPS backend agar WebSocket `wss://` pada Kamera Live berjalan di perangkat mobile).
