import type { AxiosProgressEvent } from "axios";
import { apiClient } from "@/lib/api-client";
import type { VideoGameMode } from "@/lib/detection-preferences";

export type { VideoGameMode } from "@/lib/detection-preferences";

export type VideoPoint = { x: number; y: number };
export type VideoTrajectoryPoint = {
  frame_idx: number;
  timestamp: number;
  pixel: VideoPoint;
  court: VideoPoint | null;
  confidence: number;
};

export type VideoBounce = {
  bounce_index: number;
  frame_idx: number;
  timestamp: number;
  pixel_coord: VideoPoint;
  court_coord: VideoPoint | null;
  speed_kmh: number | null;
  is_in: boolean | null;
  distance_to_line_cm: number | null;
  hit_frame_idx?: number | null;
};

export type VideoAnalysisSummary = {
  total_shots: number | null;
  total_bounces: number;
  in_count: number | null;
  out_count: number | null;
  in_percentage: number | null;
  max_speed_kmh: number | null;
  avg_speed_kmh: number | null;
};

export type VideoAnalysisResult = {
  video_id: string;
  filename: string;
  fps: number;
  total_frames: number;
  duration_seconds: number;
  bounces: VideoBounce[];
  summary: VideoAnalysisSummary;
  trajectory_sample: VideoTrajectoryPoint[];
  pipeline?: VideoAnalysisPipeline | null;
};

export type VideoAnalysisPipeline = {
  original_filename?: string | null;
  created_at?: string | null;
  detector?: string | null;
  tracknet_backend?: string | null;
  bounce_method?: string | null;
  calibration?: string | null;
  game_mode?: VideoGameMode | null;
  court_reliable?: boolean | null;
  speed_method?: string | null;
  speed?: Record<string, number>;
  device?: string | null;
  frames_processed?: number;
  frames_with_ball?: number;
  processing_seconds?: number | null;
  processing_fps?: number | null;
  processing_to_video_ratio?: number | null;
  timings_s?: Record<string, number>;
  timestamp_resolution_s?: number | null;
  warnings?: string[];
  [key: string]: unknown;
};

export type AnalyzeVideoOptions = {
  /** Empat sudut lapangan: kiri-jauh, kanan-jauh, kanan-dekat, kiri-dekat. */
  calibrationCorners?: [VideoPoint, VideoPoint, VideoPoint, VideoPoint];
  gameMode?: VideoGameMode;
  onUploadProgress?: (progress: number | null, event: AxiosProgressEvent) => void;
  signal?: AbortSignal;
};

/** Kontrak job yang dipakai backend dengan pemrosesan asynchronous. */
export type VideoJobStatus = "queued" | "processing" | "done" | "failed";

export type VideoAnalysisJob = {
  job_id: string;
  status: VideoJobStatus;
  filename: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  frames_done: number;
  total_frames: number | null;
  progress: number;
  eta_seconds: number | null;
  queue_position: number | null;
  error: string | null;
  result_url: string | null;
};

export type VideoAnalysisListItem = {
  video_id: string;
  filename: string;
  original_filename: string | null;
  created_at: string | null;
  duration_seconds: number;
  total_bounces: number;
  in_count: number | null;
  out_count: number | null;
  in_percentage: number | null;
  max_speed_kmh: number | null;
  detector: string | null;
  calibration: string | null;
  game_mode: VideoGameMode | null;
};

/** Nama tipe lama dipertahankan untuk pemanggil yang sudah menggunakannya. */
export type UploadVideoOptions = AnalyzeVideoOptions;

const ANALYSIS_ENDPOINT = "v1/analysis";

function createVideoFormData(
  file: File,
  corners?: AnalyzeVideoOptions["calibrationCorners"],
  gameMode?: VideoGameMode,
): FormData {
  const formData = new FormData();
  formData.append("file", file);

  if (corners) {
    formData.append("calibration_corners", JSON.stringify(corners.map(({ x, y }) => [x, y])));
  }
  if (gameMode) formData.append("game_mode", gameMode);

  return formData;
}

/** POST /api/v1/analysis/analyze — kirim video untuk dianalisis sampai selesai. */
export async function analyzeUploadedVideo(
  file: File,
  options: AnalyzeVideoOptions = {},
): Promise<VideoAnalysisResult> {
  const response = await apiClient.post<VideoAnalysisResult>(
    `${ANALYSIS_ENDPOINT}/analyze`,
    createVideoFormData(file, options.calibrationCorners, options.gameMode),
    {
      // Analisis berjalan sampai semua frame selesai diproses.
      timeout: 0,
      signal: options.signal,
      onUploadProgress: options.onUploadProgress
        ? (event) => {
            const progress = event.total ? event.loaded / event.total : null;
            options.onUploadProgress?.(progress, event);
          }
        : undefined,
    },
  );

  return response.data;
}

/** POST /api/v1/analysis/jobs — endpoint asynchronous pada backend branch tertentu. */
export async function uploadVideoForAnalysis(
  file: File,
  options: AnalyzeVideoOptions = {},
): Promise<VideoAnalysisJob> {
  const response = await apiClient.post<VideoAnalysisJob>(
    `${ANALYSIS_ENDPOINT}/jobs`,
    createVideoFormData(file, options.calibrationCorners, options.gameMode),
    {
      // Unggahan video dapat jauh lebih lama dari timeout standar apiClient.
      timeout: 0,
      signal: options.signal,
      onUploadProgress: options.onUploadProgress
        ? (event) => {
            const progress = event.total ? event.loaded / event.total : null;
            options.onUploadProgress?.(progress, event);
          }
        : undefined,
    },
  );
  return response.data;
}

/** GET /api/v1/analysis/jobs/{job_id} — endpoint asynchronous pada backend branch tertentu. */
export async function getVideoAnalysisJob(jobId: string): Promise<VideoAnalysisJob> {
  const response = await apiClient.get<VideoAnalysisJob>(
    `${ANALYSIS_ENDPOINT}/jobs/${encodeURIComponent(jobId)}`,
    { timeout: 30_000, "axios-retry": { retries: 0 } },
  );
  return response.data;
}

export type SubscribeVideoJobOptions = {
  onUpdate: (job: VideoAnalysisJob) => void;
  onFallback?: () => void;
};

export function getVideoAnalysisJobEventsUrl(jobId: string): string {
  const configuredUrl = import.meta.env.VITE_API_URL;
  if (!configuredUrl) throw new Error("Endpoint API belum dikonfigurasi.");

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost";
  const base = new URL(configuredUrl.endsWith("/") ? configuredUrl : `${configuredUrl}/`, origin);
  return new URL(`${ANALYSIS_ENDPOINT}/jobs/${encodeURIComponent(jobId)}/events`, base).toString();
}

/**
 * GET /api/v1/analysis/jobs/{job_id}/events (SSE) — langganan progres job real-time.
 * Jika EventSource tidak didukung atau endpoint SSE belum tersedia di backend,
 * memanggil `onFallback` agar UI otomatis beralih ke polling `GET /jobs/{job_id}`.
 */
export function subscribeVideoAnalysisJob(
  jobId: string,
  { onUpdate, onFallback }: SubscribeVideoJobOptions,
): () => void {
  if (typeof EventSource === "undefined") {
    onFallback?.();
    return () => {};
  }

  let closed = false;
  let completed = false;
  let source: EventSource;

  try {
    source = new EventSource(getVideoAnalysisJobEventsUrl(jobId));
  } catch {
    onFallback?.();
    return () => {};
  }

  const close = () => {
    if (closed) return;
    closed = true;
    source.close();
  };

  const handleEvent = (event: MessageEvent<string>) => {
    if (closed) return;
    try {
      const job = JSON.parse(event.data) as VideoAnalysisJob;
      if (job.status === "done" || job.status === "failed") {
        completed = true;
        close();
      }
      onUpdate(job);
    } catch {
      // Abaikan event non-JSON (misal heartbeat/komentar).
    }
  };

  source.onmessage = handleEvent;
  source.addEventListener("progress", handleEvent);
  source.addEventListener("done", handleEvent);
  source.addEventListener("failed", handleEvent);

  source.onerror = () => {
    if (closed || completed) return;
    close();
    onFallback?.();
  };

  return close;
}

/** GET /api/v1/analysis/jobs — endpoint asynchronous pada backend branch tertentu. */
export async function listVideoAnalysisJobs(limit = 50): Promise<VideoAnalysisJob[]> {
  const response = await apiClient.get<VideoAnalysisJob[]>(`${ANALYSIS_ENDPOINT}/jobs`, {
    params: { limit },
  });
  return response.data;
}

/** GET /api/v1/analysis/result/{video_id} — ambil hasil analisis video. */
export async function getVideoAnalysisResult(videoId: string): Promise<VideoAnalysisResult> {
  const response = await apiClient.get<VideoAnalysisResult>(
    `${ANALYSIS_ENDPOINT}/result/${encodeURIComponent(videoId)}`,
    { timeout: 30_000, "axios-retry": { retries: 0 } },
  );
  return response.data;
}

/** GET /api/v1/analysis/sample — ambil data hasil contoh untuk preview. */
export async function getSampleVideoAnalysis(): Promise<VideoAnalysisResult> {
  const response = await apiClient.get<VideoAnalysisResult>(`${ANALYSIS_ENDPOINT}/sample`);
  return response.data;
}

/** POST /api/v1/analysis/analyze dengan nama lama untuk menjaga kompatibilitas. */
export const analyzeVideoImmediately = analyzeUploadedVideo;

/** GET /api/v1/analysis/results — ringkasan historis pada backend branch tertentu. */
export async function listVideoAnalysisResults(limit = 50): Promise<VideoAnalysisListItem[]> {
  const response = await apiClient.get<VideoAnalysisListItem[]>(`${ANALYSIS_ENDPOINT}/results`, {
    params: { limit },
  });
  return response.data;
}
