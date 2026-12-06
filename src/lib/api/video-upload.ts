import type { AxiosProgressEvent } from 'axios'
import { apiClient } from '@/lib/api-client'

export type CourtPoint = { x: number; y: number }
export type VideoPoint = {
  frame_idx: number
  timestamp: number
  pixel: CourtPoint
  court: CourtPoint | null
  confidence: number
}

export type VideoBounce = {
  frame_idx: number
  timestamp: number
  pixel_coord: CourtPoint
  court_coord: CourtPoint
  speed_kmh: number | null
  is_in: boolean
  distance_to_line_cm: number
  bounce_index: number
}

export type VideoAnalysisSummary = {
  total_shots: number | null
  total_bounces: number
  in_count: number
  out_count: number
  in_percentage: number
  max_speed_kmh: number | null
  avg_speed_kmh: number | null
}

export type VideoAnalysisResult = {
  video_id: string
  filename: string
  fps: number
  total_frames: number
  duration_seconds: number
  bounces: VideoBounce[]
  summary: VideoAnalysisSummary
  trajectory_sample: VideoPoint[]
  pipeline: Record<string, unknown> | null
}

export type VideoJobStatus = 'queued' | 'processing' | 'done' | 'failed'

export type VideoAnalysisJob = {
  job_id: string
  status: VideoJobStatus
  filename: string | null
  created_at: string
  started_at: string | null
  finished_at: string | null
  frames_done: number
  total_frames: number | null
  progress: number
  eta_seconds: number | null
  queue_position: number | null
  error: string | null
  result_url: string | null
}

export type VideoAnalysisListItem = {
  video_id: string
  filename: string
  original_filename: string | null
  created_at: string | null
  duration_seconds: number
  total_bounces: number
  in_count: number
  out_count: number
  in_percentage: number
  max_speed_kmh: number | null
  detector: string | null
  calibration: string | null
}

export type UploadVideoOptions = {
  /** Empat titik lapangan: kiri-jauh, kanan-jauh, kanan-dekat, kiri-dekat. */
  calibrationCorners?: [CourtPoint, CourtPoint, CourtPoint, CourtPoint]
  onUploadProgress?: (progress: number | null, event: AxiosProgressEvent) => void
  signal?: AbortSignal
}

const ANALYSIS_ENDPOINT = 'v1/analysis'

/** POST /api/v1/analysis/jobs — unggah video dan buat job analisis asynchronous. */
export async function uploadVideoForAnalysis(
  file: File,
  options: UploadVideoOptions = {},
): Promise<VideoAnalysisJob> {
  const formData = new FormData()
  formData.append('file', file)

  if (options.calibrationCorners) {
    const corners = options.calibrationCorners.map(({ x, y }) => [x, y])
    formData.append('calibration_corners', JSON.stringify(corners))
  }

  const response = await apiClient.post<VideoAnalysisJob>(`${ANALYSIS_ENDPOINT}/jobs`, formData, {
    signal: options.signal,
    onUploadProgress: options.onUploadProgress
      ? (event) => {
          const progress = event.total ? event.loaded / event.total : null
          options.onUploadProgress?.(progress, event)
        }
      : undefined,
  })

  return response.data
}

/** GET /api/v1/analysis/jobs/{job_id} — baca status/progres satu job. */
export async function getVideoAnalysisJob(jobId: string): Promise<VideoAnalysisJob> {
  const response = await apiClient.get<VideoAnalysisJob>(
    `${ANALYSIS_ENDPOINT}/jobs/${encodeURIComponent(jobId)}`,
  )
  return response.data
}

/** GET /api/v1/analysis/jobs — daftar job analisis pada server. */
export async function listVideoAnalysisJobs(limit = 50): Promise<VideoAnalysisJob[]> {
  const response = await apiClient.get<VideoAnalysisJob[]>(`${ANALYSIS_ENDPOINT}/jobs`, {
    params: { limit },
  })
  return response.data
}

/** GET /api/v1/analysis/result/{video_id} — ambil hasil lengkap sebuah video. */
export async function getVideoAnalysisResult(videoId: string): Promise<VideoAnalysisResult> {
  const response = await apiClient.get<VideoAnalysisResult>(
    `${ANALYSIS_ENDPOINT}/result/${encodeURIComponent(videoId)}`,
  )
  return response.data
}

/** GET /api/v1/analysis/results — daftar ringkasan hasil video. */
export async function listVideoAnalysisResults(limit = 50): Promise<VideoAnalysisListItem[]> {
  const response = await apiClient.get<VideoAnalysisListItem[]>(`${ANALYSIS_ENDPOINT}/results`, {
    params: { limit },
  })
  return response.data
}

/** POST /api/v1/analysis/analyze — endpoint lama yang menunggu sampai analisis selesai. */
export async function analyzeVideoImmediately(
  file: File,
  options: UploadVideoOptions = {},
): Promise<VideoAnalysisResult> {
  const formData = new FormData()
  formData.append('file', file)

  if (options.calibrationCorners) {
    const corners = options.calibrationCorners.map(({ x, y }) => [x, y])
    formData.append('calibration_corners', JSON.stringify(corners))
  }

  const response = await apiClient.post<VideoAnalysisResult>(`${ANALYSIS_ENDPOINT}/analyze`, formData, {
    // Endpoint ini menunggu seluruh analisis video selesai; backend dapat memproses
    // beberapa menit, jadi jangan gunakan timeout 10 detik dari apiClient.
    timeout: 0,
    signal: options.signal,
    onUploadProgress: options.onUploadProgress
      ? (event) => {
          const progress = event.total ? event.loaded / event.total : null
          options.onUploadProgress?.(progress, event)
        }
      : undefined,
  })

  return response.data
}

/** GET /api/v1/analysis/sample — ambil hasil sample untuk preview frontend. */
export async function getSampleVideoAnalysis(): Promise<VideoAnalysisResult> {
  const response = await apiClient.get<VideoAnalysisResult>(`${ANALYSIS_ENDPOINT}/sample`)
  return response.data
}
