import { apiClient } from "@/lib/api-client";
import type { VideoBounce } from "@/lib/api/video-upload";

export type Point = { x: number; y: number };

export type LiveTelemetry = {
  event?: string;
  session_id?: string;
  frame_idx?: number;
  timestamp?: number;
  ball_detected?: boolean;
  current_speed_kmh?: number | null;
  bounce_detected?: boolean;
  last_bounce?: VideoBounce | null;
  recent_trajectory?: Point[];
};

export type LiveSession = {
  session_id: string;
  created_at: number;
  is_active: boolean;
  calibrated: boolean;
  total_frames_processed: number;
  total_bounces_detected: number;
};

export function createLiveSocket(): WebSocket {
  const configuredUrl = import.meta.env.VITE_API_URL;
  if (!configuredUrl) throw new Error("Endpoint API belum dikonfigurasi.");

  const url = new URL("v1/live/ws", configuredUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return new WebSocket(url);
}

export async function calibrateLiveSession(sessionId: string, corners: Point[]) {
  const response = await apiClient.post("v1/live/calibrate", {
    session_id: sessionId,
    corners,
  });
  return response.data;
}

export async function getLiveSessions(): Promise<LiveSession[]> {
  const response = await apiClient.get("v1/live/sessions");
  const data: unknown = response.data;
  if (Array.isArray(data)) return data as LiveSession[];
  if (data && typeof data === "object" && "sessions" in data && Array.isArray(data.sessions)) {
    return data.sessions as LiveSession[];
  }
  return [];
}
