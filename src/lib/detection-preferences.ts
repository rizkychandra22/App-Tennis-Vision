export type VideoGameMode = "singles" | "doubles";

const VIDEO_GAME_MODE_KEY = "ai-tennis-vision.video-game-mode";

export function getVideoGameMode(): VideoGameMode {
  if (typeof window === "undefined") return "singles";

  try {
    return window.localStorage.getItem(VIDEO_GAME_MODE_KEY) === "doubles" ? "doubles" : "singles";
  } catch {
    return "singles";
  }
}

export function saveVideoGameMode(mode: VideoGameMode): void {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem(VIDEO_GAME_MODE_KEY, mode);
  } catch {
    // Pengaturan tetap dapat dipakai selama halaman aktif meskipun storage browser tidak tersedia.
  }
}
