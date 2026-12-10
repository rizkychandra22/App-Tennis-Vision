import React, { useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import {
  ArrowRight,
  Camera,
  CloudUpload,
  FileVideo,
  Radio,
  RotateCcw,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { getApiErrorMessage } from "@/lib/api-client";
import { getVideoGameMode } from "@/lib/detection-preferences";
import {
  getVideoAnalysisJob,
  getVideoAnalysisResult,
  subscribeVideoAnalysisJob,
  uploadVideoForAnalysis,
  type VideoAnalysisJob,
  type VideoAnalysisResult,
} from "@/lib/api/video-upload";
import {
  calibrateLiveSession,
  createLiveSocket,
  getLiveSessions,
  type LiveTelemetry,
  type Point,
} from "@/lib/api/live-stream";

type AnalysisMode = "upload" | "live";
type LiveStatus = "idle" | "requesting" | "connecting" | "connected" | "error";
type UploadPhase =
  | "idle"
  | "uploading"
  | "queued"
  | "processing"
  | "loading-result"
  | "done"
  | "failed"
  | "status-unavailable";

function formatEta(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  const rounded = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(rounded / 60);
  const remainingSeconds = rounded % 60;
  return minutes > 0 ? `${minutes} m ${remainingSeconds} dtk` : `${remainingSeconds} dtk`;
}

export default function AnalysisPage() {
  const [mode, setMode] = useState<AnalysisMode>("upload");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>("idle");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [videoJob, setVideoJob] = useState<VideoAnalysisJob | null>(null);
  const [videoResult, setVideoResult] = useState<VideoAnalysisResult | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [pollMessage, setPollMessage] = useState("");
  const [liveStatus, setLiveStatus] = useState<LiveStatus>("idle");
  const [liveError, setLiveError] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [telemetry, setTelemetry] = useState<LiveTelemetry | null>(null);
  const [corners, setCorners] = useState<Point[]>([]);
  const [calibrationMessage, setCalibrationMessage] = useState("");
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [sessionCount, setSessionCount] = useState<number | null>(null);
  const [videoSize, setVideoSize] = useState({ width: 0, height: 0 });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameTimerRef = useRef<number | null>(null);
  const jobPollTimerRef = useRef<number | null>(null);
  const jobStreamCleanupRef = useRef<(() => void) | null>(null);
  const uploadRunRef = useRef(0);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const isUploadBusy =
    uploadPhase === "uploading" ||
    uploadPhase === "queued" ||
    uploadPhase === "processing" ||
    uploadPhase === "loading-result";

  useEffect(
    () => () => {
      if (frameTimerRef.current !== null) window.clearInterval(frameTimerRef.current);
      if (jobPollTimerRef.current !== null) window.clearTimeout(jobPollTimerRef.current);
      jobStreamCleanupRef.current?.();
      uploadRunRef.current += 1;
      uploadAbortRef.current?.abort();
      socketRef.current?.close();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  useEffect(() => {
    if (mode !== "live") return;
    let cancelled = false;
    getLiveSessions()
      .then((sessions) => {
        if (!cancelled) setSessionCount(sessions.length);
      })
      .catch(() => {
        if (!cancelled) setSessionCount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const stopLive = () => {
    if (frameTimerRef.current !== null) window.clearInterval(frameTimerRef.current);
    frameTimerRef.current = null;
    const socket = socketRef.current;
    socketRef.current = null;
    socket?.close();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setLiveStatus("idle");
    setSessionId("");
    setCorners([]);
    setTelemetry(null);
    setCalibrationMessage("");
  };

  const startLive = async () => {
    setLiveError("");
    setTelemetry(null);
    setSessionId("");
    setCorners([]);
    setLiveStatus("requesting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error("Elemen pratinjau kamera tidak tersedia.");
      video.srcObject = stream;
      await video.play();

      setLiveStatus("connecting");
      const socket = createLiveSocket();
      socketRef.current = socket;
      socket.onopen = () => {
        setLiveStatus("connected");
        frameTimerRef.current = window.setInterval(() => {
          const currentVideo = videoRef.current;
          const canvas = canvasRef.current;
          if (
            !currentVideo ||
            !canvas ||
            currentVideo.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
            socket.readyState !== WebSocket.OPEN
          )
            return;
          if (socket.bufferedAmount > 512_000) return;
          canvas.width = currentVideo.videoWidth;
          canvas.height = currentVideo.videoHeight;
          const context = canvas.getContext("2d");
          if (!context) return;
          context.drawImage(currentVideo, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (blob) => {
              if (blob && socket.readyState === WebSocket.OPEN && socket.bufferedAmount <= 512_000)
                socket.send(blob);
            },
            "image/jpeg",
            0.72,
          );
        }, 100);
      };
      socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as LiveTelemetry;
          if (payload.event === "session_started" && payload.session_id)
            setSessionId(payload.session_id);
          else setTelemetry(payload);
        } catch {
          setLiveError("Server mengirim respons live yang tidak dapat dibaca.");
        }
      };
      socket.onerror = () =>
        setLiveError("Koneksi live ke server gagal. Periksa Endpoint dan konfigurasi API.");
      socket.onclose = () => {
        if (socketRef.current === socket) {
          if (frameTimerRef.current !== null) window.clearInterval(frameTimerRef.current);
          frameTimerRef.current = null;
          setLiveStatus("error");
          setLiveError(
            (current) =>
              current ||
              "Koneksi live terputus. Hentikan lalu mulai lagi untuk menyambungkan ulang.",
          );
        }
      };
    } catch (error) {
      stopLive();
      setLiveStatus("error");
      setLiveError(
        error instanceof Error && error.name === "NotAllowedError"
          ? "Izin kamera ditolak. Izinkan akses kamera di browser lalu coba lagi."
          : getApiErrorMessage(error, "Kamera atau koneksi live tidak dapat dimulai."),
      );
    }
  };

  const selectCourtCorner = (event: React.MouseEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    if (!video.videoWidth || corners.length >= 4) return;
    const rect = video.getBoundingClientRect();
    const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
    const renderedWidth = video.videoWidth * scale;
    const renderedHeight = video.videoHeight * scale;
    const left = rect.left + (rect.width - renderedWidth) / 2;
    const top = rect.top + (rect.height - renderedHeight) / 2;
    if (
      event.clientX < left ||
      event.clientX > left + renderedWidth ||
      event.clientY < top ||
      event.clientY > top + renderedHeight
    )
      return;
    const x = Math.round((event.clientX - left) / scale);
    const y = Math.round((event.clientY - top) / scale);
    setCorners((current) => [...current, { x, y }]);
  };

  const submitCalibration = async () => {
    if (!sessionId || corners.length !== 4) return;
    setIsCalibrating(true);
    setCalibrationMessage("");
    try {
      await calibrateLiveSession(sessionId, corners);
      setCalibrationMessage("Kalibrasi berhasil disimpan untuk sesi ini.");
    } catch (error) {
      setCalibrationMessage(getApiErrorMessage(error, "Kalibrasi gagal dikirim."));
    } finally {
      setIsCalibrating(false);
    }
  };

  const clearVideoAnalysis = () => {
    setPollMessage("");
    uploadRunRef.current += 1;
    if (jobPollTimerRef.current !== null) window.clearTimeout(jobPollTimerRef.current);
    jobPollTimerRef.current = null;
    jobStreamCleanupRef.current?.();
    jobStreamCleanupRef.current = null;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    setUploadPhase("idle");
    setUploadProgress(null);
    setVideoJob(null);
    setVideoResult(null);
    setUploadError("");
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    clearVideoAnalysis();
    setSelectedFile(file);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !isUploadBusy) {
      clearVideoAnalysis();
      setSelectedFile(file);
    }
  };

  const handleJobUpdate = async (job: VideoAnalysisJob, runId: number): Promise<boolean> => {
    if (runId !== uploadRunRef.current) return true;
    setVideoJob(job);

    if (job.status === "failed") {
      setPollMessage("");
      setUploadPhase("failed");
      setUploadError(job.error || "Analisis video gagal diproses oleh backend.");
      return true;
    }

    if (job.status === "done") {
      setUploadPhase("loading-result");
      try {
        const result = await getVideoAnalysisResult(job.job_id);
        if (runId !== uploadRunRef.current) return true;
        setVideoResult(result);
        setPollMessage("");
        setUploadPhase("done");
      } catch (error) {
        if (runId !== uploadRunRef.current) return true;
        setUploadPhase("status-unavailable");
        setPollMessage(
          `${getApiErrorMessage(error, "Hasil analisis belum dapat dimuat.")} Pilih Cek status untuk memeriksa analisis yang sama.`,
        );
      }
      return true;
    }

    setPollMessage("");
    setUploadPhase(job.status === "queued" ? "queued" : "processing");
    return false;
  };

  const pollVideoJob = (jobId: string, runId: number) => {
    let failedChecks = 0;
    const checkStatus = async () => {
      if (runId !== uploadRunRef.current) return;
      try {
        const job = await getVideoAnalysisJob(jobId);
        if (runId !== uploadRunRef.current) return;

        failedChecks = 0;
        const finished = await handleJobUpdate(job, runId);
        if (!finished && runId === uploadRunRef.current) {
          jobPollTimerRef.current = window.setTimeout(() => void checkStatus(), 4000);
        }
      } catch (error) {
        if (runId !== uploadRunRef.current) return;
        let statusError: unknown = error;
        let status = isAxiosError(statusError) ? statusError.response?.status : undefined;

        if (status === 404) {
          try {
            const result = await getVideoAnalysisResult(jobId);
            if (runId !== uploadRunRef.current) return;
            setVideoResult(result);
            setPollMessage("");
            setUploadPhase("done");
            return;
          } catch (resultError) {
            if (runId !== uploadRunRef.current) return;
            const resultStatus = isAxiosError(resultError)
              ? resultError.response?.status
              : undefined;
            if (resultStatus === 404) {
              setVideoJob(null);
              setUploadPhase("failed");
              setPollMessage("");
              setUploadError(
                "Status job hilang dan hasil analisis belum tersimpan. Pilih Coba lagi untuk mengunggah ulang video.",
              );
              return;
            }
            statusError = resultError;
            status = resultStatus;
          }
        }

        const canRetry =
          isAxiosError(statusError) &&
          statusError.code !== "ERR_CANCELED" &&
          (status === undefined || status === 408 || status === 429 || status >= 500);
        failedChecks += 1;
        if (canRetry && failedChecks <= 3) {
          setPollMessage(
            "Respons server terlambat atau koneksi terganggu. Mengecek kembali analisis yang sama…",
          );
          jobPollTimerRef.current = window.setTimeout(() => void checkStatus(), 5000);
          return;
        }
        setUploadPhase("status-unavailable");
        setPollMessage(
          `${getApiErrorMessage(statusError, "Status analisis belum dapat diambil.")} Pilih Cek status untuk memeriksa analisis yang sama.`,
        );
      }
    };

    void checkStatus();
  };

  const watchVideoJob = (jobId: string, runId: number) => {
    jobStreamCleanupRef.current?.();
    if (jobPollTimerRef.current !== null) window.clearTimeout(jobPollTimerRef.current);
    jobPollTimerRef.current = null;

    jobStreamCleanupRef.current = subscribeVideoAnalysisJob(jobId, {
      onUpdate: (job) => {
        void handleJobUpdate(job, runId);
      },
      onFallback: () => {
        if (runId !== uploadRunRef.current) return;
        jobStreamCleanupRef.current = null;
        pollVideoJob(jobId, runId);
      },
    });
  };

  const startVideoAnalysis = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!selectedFile || isUploadBusy) return;

    if (
      (uploadPhase === "failed" || uploadPhase === "status-unavailable") &&
      videoJob &&
      videoJob.status !== "failed"
    ) {
      uploadRunRef.current += 1;
      const runId = uploadRunRef.current;
      setUploadError("");
      setPollMessage("");
      setUploadPhase(
        videoJob.status === "queued"
          ? "queued"
          : videoJob.status === "done"
            ? "loading-result"
            : "processing",
      );
      watchVideoJob(videoJob.job_id, runId);
      return;
    }

    if (jobPollTimerRef.current !== null) window.clearTimeout(jobPollTimerRef.current);
    jobStreamCleanupRef.current?.();
    jobStreamCleanupRef.current = null;
    uploadRunRef.current += 1;
    const runId = uploadRunRef.current;
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploadPhase("uploading");
    setUploadProgress(0);
    setVideoJob(null);
    setVideoResult(null);
    setUploadError("");
    setPollMessage("");

    try {
      const job = await uploadVideoForAnalysis(selectedFile, {
        gameMode: getVideoGameMode(),
        signal: controller.signal,
        onUploadProgress: (progress) => setUploadProgress(progress),
      });
      if (runId !== uploadRunRef.current) return;
      setVideoJob(job);
      setUploadProgress(1);
      setUploadPhase(job.status === "queued" ? "queued" : "processing");
      watchVideoJob(job.job_id, runId);
    } catch (error) {
      if (runId !== uploadRunRef.current) return;
      setUploadPhase("failed");
      setUploadError(getApiErrorMessage(error, "Video gagal diunggah."));
    } finally {
      if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
    }
  };

  const removeSelectedFile = (event: React.MouseEvent) => {
    event.stopPropagation();
    clearVideoAnalysis();
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  return (
    <div className="space-y-4 pt-1">
      <div className="grid grid-cols-2 p-1 bg-muted/60 border border-border/60 rounded-2xl">
        {(["upload", "live"] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setMode(item)}
            className={cn(
              "flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-semibold transition-all duration-200 select-none",
              mode === item
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {item === "upload" ? (
              <CloudUpload className="size-4" />
            ) : (
              <Radio className="size-4 text-emerald-500" />
            )}
            <span>{item === "upload" ? "Upload Video" : "Kamera Live"}</span>
          </button>
        ))}
      </div>

      {mode === "upload" && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp4,.mov,.avi,.mkv,.webm,video/mp4,video/quicktime,video/x-msvideo,video/x-matroska,video/webm"
            className="hidden"
            onChange={handleFileChange}
          />
          <Card
            onDrop={handleDrop}
            onDragOver={(event) => {
              event.preventDefault();
              if (!isUploadBusy) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            className={`rounded-3xl border-border/60 shadow-xs bg-card transition-all ${isUploadBusy ? "opacity-90" : ""} min-h-[340px] flex flex-col justify-center ${isDragging ? "border-primary ring-2 ring-primary/20 bg-primary/5" : ""}`}
          >
            <CardContent className="p-6 flex flex-col items-center justify-center text-center">
              {selectedFile ? (
                <div className="w-full flex flex-col items-center">
                  <div className="size-14 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary mb-3">
                    <FileVideo className="size-7" />
                  </div>
                  <Badge variant="secondary" className="mb-2 text-[10px] font-mono">
                    {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB •{" "}
                    {selectedFile.type.split("/")[1]?.toUpperCase() || "VIDEO"}
                  </Badge>
                  <h2 className="text-base font-bold mb-1 max-w-[220px] truncate">
                    {selectedFile.name}
                  </h2>
                  <p className="text-xs text-muted-foreground mb-5">
                    {isUploadBusy ? "Video sedang diproses." : "Siap untuk dianalisis oleh sistem."}
                  </p>
                  <div className="grid grid-cols-2 gap-2 w-full max-w-[240px]">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={removeSelectedFile}
                      disabled={isUploadBusy}
                      className="rounded-full text-xs h-10 px-3"
                    >
                      <X className="size-3.5" /> Ganti
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={startVideoAnalysis}
                      disabled={isUploadBusy}
                      aria-busy={isUploadBusy}
                      className="rounded-full text-xs h-10 px-3"
                    >
                      <span>
                        {uploadPhase === "done"
                          ? "Analisis ulang"
                          : uploadPhase === "status-unavailable"
                            ? "Cek status"
                            : uploadPhase === "failed"
                              ? "Coba lagi"
                              : isUploadBusy
                                ? "Memproses…"
                                : "Proses"}
                      </span>
                      {isUploadBusy ? (
                        <Spinner className="size-3.5" aria-label="Sedang memproses" />
                      ) : (
                        <ArrowRight className="size-3.5" />
                      )}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center">
                  <div className="size-14 rounded-2xl bg-muted/60 border border-border/60 flex items-center justify-center mb-4">
                    <CloudUpload className="size-8" />
                  </div>
                  <h2 className="text-base font-bold mb-1.5">Upload Video Tenis</h2>
                  <p className="text-xs text-muted-foreground max-w-[240px] leading-relaxed mb-5">
                    Pilih file video rekaman untuk diproses.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!isUploadBusy) fileInputRef.current?.click();
                    }}
                    disabled={isUploadBusy}
                    className="rounded-full text-xs px-4 h-9"
                  >
                    Pilih File Video
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
          {uploadPhase !== "idle" && (
            <Card className="rounded-2xl border-border/60 shadow-xs bg-card">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold">
                    {uploadPhase === "uploading"
                      ? "Mengunggah video"
                      : uploadPhase === "queued"
                        ? "Menunggu antrean"
                        : uploadPhase === "processing"
                          ? "Menganalisis video"
                          : uploadPhase === "loading-result"
                            ? "Memuat hasil analisis"
                            : uploadPhase === "done"
                              ? "Analisis selesai"
                              : uploadPhase === "status-unavailable"
                                ? "Status analisis belum tersedia"
                                : "Analisis gagal"}
                  </p>
                  {(uploadPhase === "done" || uploadPhase === "failed") && (
                    <Badge variant={uploadPhase === "done" ? "secondary" : "destructive"}>
                      {uploadPhase === "done" ? "Selesai" : "Gagal"}
                    </Badge>
                  )}
                </div>

                {uploadPhase === "uploading" && (
                  <>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-[width]"
                        style={{
                          width: `${uploadProgress === null ? 5 : Math.max(0, Math.min(100, uploadProgress * 100))}%`,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {uploadProgress === null
                        ? "Mengirim file ke server…"
                        : `${Math.round(uploadProgress * 100)}% terkirim`}
                    </p>
                  </>
                )}

                {(uploadPhase === "queued" ||
                  uploadPhase === "processing" ||
                  uploadPhase === "loading-result") &&
                  videoJob && (
                    <>
                      {uploadPhase !== "loading-result" && (
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary transition-[width]"
                            style={{
                              width: `${Math.max(0, Math.min(100, videoJob.progress * 100))}%`,
                            }}
                          />
                        </div>
                      )}
                      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <span>
                          {videoJob.status === "queued"
                            ? `Posisi antrean: ${videoJob.queue_position ?? "—"}`
                            : `${Math.round(videoJob.progress * 100)}% · ${videoJob.frames_done}${videoJob.total_frames ? `/${videoJob.total_frames}` : ""} frame`}
                        </span>
                        {formatEta(videoJob.eta_seconds) && (
                          <span>Perkiraan: {formatEta(videoJob.eta_seconds)}</span>
                        )}
                      </div>
                    </>
                  )}

                {pollMessage && (
                  <p role="status" className="text-xs text-muted-foreground">
                    {pollMessage}
                  </p>
                )}
                {uploadError && (
                  <p role="alert" className="text-xs text-destructive">
                    {uploadError}
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {videoResult && (
            <Card className="rounded-2xl border-border/60 shadow-xs bg-card">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold">Ringkasan hasil</h3>
                    <p className="text-[11px] text-muted-foreground">
                      Video {videoResult.duration_seconds.toFixed(1)} detik ·{" "}
                      {videoResult.fps.toFixed(1)} FPS · {videoResult.total_frames} frame
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Proses{" "}
                      {videoResult.pipeline?.processing_seconds == null
                        ? "—"
                        : `${videoResult.pipeline.processing_seconds.toFixed(1)} detik`}{" "}
                      ·{" "}
                      {videoResult.pipeline?.processing_fps == null
                        ? "—"
                        : `${videoResult.pipeline.processing_fps.toFixed(2)} frame/detik`}
                    </p>
                  </div>
                  {videoResult.pipeline?.game_mode && (
                    <Badge variant="outline">
                      {videoResult.pipeline.game_mode === "doubles" ? "Ganda" : "Tunggal"}
                    </Badge>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="rounded-xl bg-muted/50 p-3">
                    <p className="text-[10px] text-muted-foreground">Bounce</p>
                    <p className="text-sm font-semibold">{videoResult.summary.total_bounces}</p>
                  </div>
                  <div className="rounded-xl bg-muted/50 p-3">
                    <p className="text-[10px] text-muted-foreground">IN / OUT</p>
                    <p className="text-sm font-semibold">
                      {videoResult.summary.in_count == null || videoResult.summary.out_count == null
                        ? "Tidak diketahui"
                        : `${videoResult.summary.in_count} / ${videoResult.summary.out_count}`}
                    </p>
                  </div>
                  <div className="rounded-xl bg-muted/50 p-3">
                    <p className="text-[10px] text-muted-foreground">Kecepatan maks.</p>
                    <p className="text-sm font-semibold">
                      {videoResult.summary.max_speed_kmh == null
                        ? "—"
                        : `${videoResult.summary.max_speed_kmh.toFixed(1)} km/jam`}
                    </p>
                  </div>
                  <div className="rounded-xl bg-muted/50 p-3">
                    <p className="text-[10px] text-muted-foreground">IN</p>
                    <p className="text-sm font-semibold">
                      {videoResult.summary.in_percentage == null
                        ? "Tidak diketahui"
                        : `${videoResult.summary.in_percentage.toFixed(1)}%`}
                    </p>
                  </div>
                </div>
                {videoResult.pipeline?.speed_method === "avg_hit_to_bounce" && (
                  <p className="text-[10px] text-muted-foreground">
                    Kecepatan adalah rata-rata dari pukulan sampai pantulan, bukan kecepatan bola
                    saat lepas raket.
                  </p>
                )}
                {videoResult.bounces.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold">Pantulan terdeteksi</p>
                    <div className="scrollbar-hidden max-h-48 overflow-y-auto divide-y divide-border/60">
                      {videoResult.bounces.map((bounce) => {
                        const callLabel =
                          bounce.is_in === true
                            ? "IN"
                            : bounce.is_in === false
                              ? "OUT"
                              : "Tidak diketahui";
                        const callClass =
                          bounce.is_in === true
                            ? "text-emerald-600"
                            : bounce.is_in === false
                              ? "text-destructive"
                              : "text-muted-foreground";
                        return (
                          <div
                            key={`${bounce.bounce_index}-${bounce.frame_idx}`}
                            className="flex items-center justify-between gap-2 py-2 text-[11px]"
                          >
                            <span title={`Frame ${bounce.frame_idx}`}>
                              Bounce {bounce.bounce_index} · {bounce.timestamp.toFixed(2)} dtk
                            </span>
                            <span className={callClass}>{callLabel}</span>
                            <span className="text-muted-foreground">
                              {bounce.speed_kmh == null
                                ? "—"
                                : `${bounce.speed_kmh.toFixed(1)} km/jam`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {videoResult.bounces.length === 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    Tidak ada pantulan yang terdeteksi pada video ini.
                  </p>
                )}
                {Array.isArray(videoResult.pipeline?.warnings) &&
                  videoResult.pipeline.warnings.length > 0 && (
                    <div
                      role="status"
                      className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] text-muted-foreground"
                    >
                      <p className="font-semibold text-foreground mb-1">Catatan hasil</p>
                      {videoResult.pipeline.warnings.map((warning, index) => (
                        <p key={`${index}-${String(warning)}`}>• {String(warning)}</p>
                      ))}
                    </div>
                  )}
              </CardContent>
            </Card>
          )}
          <p className="text-[11px] text-center text-muted-foreground">
            Mode video rekaman • Format: MP4, MOV, AVI, MKV, WEBM.
          </p>
        </>
      )}

      {mode === "live" && (
        <>
          <Card className="rounded-3xl border-border/60 shadow-xs bg-card">
            <CardContent className="p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold">Kamera Live Streaming</h2>
                  <p className="text-xs text-muted-foreground mt-1">
                    Kamera browser mengirim frame ke sistem untuk dianalisis.
                  </p>
                </div>
                <Badge
                  variant={liveStatus === "connected" ? "secondary" : "outline"}
                  className="shrink-0 gap-1.5"
                >
                  {liveStatus === "connected" ? (
                    <Wifi className="size-3" />
                  ) : (
                    <WifiOff className="size-3" />
                  )}
                  {liveStatus === "connected"
                    ? "Terhubung"
                    : liveStatus === "requesting"
                      ? "Meminta kamera"
                      : liveStatus === "connecting"
                        ? "Menghubungkan"
                        : liveStatus === "error"
                          ? "Terputus"
                          : "Belum aktif"}
                </Badge>
              </div>

              <div className="relative overflow-hidden rounded-2xl bg-black aspect-video">
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  onLoadedMetadata={(event) =>
                    setVideoSize({
                      width: event.currentTarget.videoWidth,
                      height: event.currentTarget.videoHeight,
                    })
                  }
                  onClick={selectCourtCorner}
                  className="size-full object-contain cursor-crosshair"
                  aria-label="Pratinjau kamera dan pemilihan titik lapangan"
                />
                {corners.map((point, index) => {
                  const scale =
                    videoSize.width && videoSize.height
                      ? Math.min(100 / videoSize.width, 100 / videoSize.height)
                      : 0;
                  const widthRatio = (videoSize.width * scale) / 100;
                  const heightRatio = (videoSize.height * scale) / 100;
                  return (
                    <span
                      key={`${point.x}-${point.y}`}
                      className="absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-emerald-500 text-[10px] font-bold text-white flex items-center justify-center pointer-events-none"
                      style={{
                        left: `${(1 - widthRatio) * 50 + (videoSize.width ? (point.x / videoSize.width) * widthRatio * 100 : 0)}%`,
                        top: `${(1 - heightRatio) * 50 + (videoSize.height ? (point.y / videoSize.height) * heightRatio * 100 : 0)}%`,
                      }}
                    >
                      {index + 1}
                    </span>
                  );
                })}
                {liveStatus === "idle" && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80 pointer-events-none">
                    <Camera className="size-8" />
                    <span className="text-xs">Pratinjau kamera muncul di sini</span>
                  </div>
                )}
              </div>
              <canvas ref={canvasRef} className="hidden" />

              <div>
                {liveStatus === "idle" || liveStatus === "error" ? (
                  <Button
                    type="button"
                    onClick={startLive}
                    className="w-full rounded-full h-10 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <Camera className="size-4 mr-2" /> Mulai kamera live
                  </Button>
                ) : (
                  <Button
                    type="button"
                    onClick={stopLive}
                    variant="outline"
                    className="w-full rounded-full h-10 text-xs font-semibold"
                  >
                    <WifiOff className="size-4 mr-2" /> Hentikan sesi
                  </Button>
                )}
              </div>
              {liveError && (
                <p role="alert" className="text-xs text-destructive">
                  {liveError}
                </p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="rounded-xl bg-muted/50 p-3">
                  <p className="text-[10px] text-muted-foreground">Bola terdeteksi</p>
                  <p className="text-sm font-semibold">
                    {telemetry?.ball_detected === true ? "Ya" : telemetry ? "Tidak" : "—"}
                  </p>
                </div>
                <div className="rounded-xl bg-muted/50 p-3">
                  <p className="text-[10px] text-muted-foreground">Kecepatan</p>
                  <p className="text-sm font-semibold">
                    {telemetry?.current_speed_kmh != null
                      ? `${telemetry.current_speed_kmh.toFixed(1)} km/jam`
                      : "—"}
                  </p>
                </div>
                <div className="rounded-xl bg-muted/50 p-3">
                  <p className="text-[10px] text-muted-foreground">Bounce</p>
                  <p className="text-sm font-semibold">
                    {telemetry?.bounce_detected ? "Terdeteksi" : telemetry ? "Belum" : "—"}
                  </p>
                </div>
                <div className="rounded-xl bg-muted/50 p-3">
                  <p className="text-[10px] text-muted-foreground">Frame</p>
                  <p className="text-sm font-semibold">{telemetry?.frame_idx ?? "—"}</p>
                </div>
              </div>

              {sessionId && (
                <div className="rounded-xl border border-border/60 p-3 space-y-2">
                  <div>
                    <p className="text-xs font-semibold">Kalibrasi lapangan</p>
                    <p className="text-[11px] text-muted-foreground">
                      Klik 4 sudut lapangan berurutan: kiri jauh, kanan jauh, kanan dekat, kiri
                      dekat ({corners.length}/4).
                    </p>
                  </div>
                  <Button
                    type="button"
                    onClick={submitCalibration}
                    disabled={corners.length !== 4 || isCalibrating}
                    className="-ml-3 w-[calc(100%+1.5rem)] rounded-full h-10 text-xs font-semibold"
                  >
                    {isCalibrating ? "Menyimpan…" : "Simpan kalibrasi"}
                  </Button>
                  {corners.length > 0 && (
                    <Button
                      type="button"
                      onClick={() => {
                        setCorners([]);
                        setCalibrationMessage("");
                      }}
                      variant="outline"
                      className="-ml-3 w-[calc(100%+1.5rem)] rounded-full h-10 text-xs font-semibold"
                    >
                      <RotateCcw className="size-4 mr-2" /> Reset titik
                    </Button>
                  )}
                  {calibrationMessage && (
                    <p role="status" className="text-xs text-muted-foreground">
                      {calibrationMessage}
                    </p>
                  )}
                </div>
              )}
              <p className="text-[10px] text-muted-foreground">
                {sessionCount === null
                  ? "Daftar sesi belum dapat dimuat."
                  : `${sessionCount} sesi tersimpan di sistem.`}{" "}
                Kamera memerlukan izin browser; RTSP belum didukung sistem saat ini.
              </p>
            </CardContent>
          </Card>
          <p className="text-[11px] text-center text-muted-foreground leading-relaxed px-1">
            Hasil analisis live bergantung pada model yang tersedia di sistem.
          </p>
        </>
      )}
    </div>
  );
}
