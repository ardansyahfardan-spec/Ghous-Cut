export type BrowserExportClip = {
  id: string;
  name: string;
  kind: "video" | "image" | "audio" | "text";
  track: number;
  start: number;
  sourceIn: number;
  duration: number;
  volume?: number;
  opacity?: number;
  transformScale?: number;
  positionX?: number;
  positionY?: number;
  rotation?: number;
  fitMode?: "contain" | "cover";
  text?: string;
  textColor?: string;
  textSize?: number;
  textBackground?: boolean;
  src: string;
};

export type BrowserExportOptions = {
  clips: BrowserExportClip[];
  aspectRatio: "16:9" | "9:16" | "1:1";
  mutedTracks?: number[];
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
};

const mimeCandidates = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm"
];

function supportedMimeType(): string {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("Browser ini belum mendukung perekaman video. Coba browser versi terbaru.");
  }
  return mimeCandidates.find(type => MediaRecorder.isTypeSupported(type)) || "";
}

function canvasSize(aspect: BrowserExportOptions["aspectRatio"]) {
  if (aspect === "9:16") return { width: 720, height: 1280 };
  if (aspect === "1:1") return { width: 1080, height: 1080 };
  return { width: 1280, height: 720 };
}

function waitForImage(image: HTMLImageElement, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException("Export dibatalkan.", "AbortError"));
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal?.removeEventListener("abort", aborted);
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve();
    };
    const aborted = () => {
      image.removeAttribute("src");
      finish(new DOMException("Export dibatalkan.", "AbortError"));
    };
    signal?.addEventListener("abort", aborted, { once: true });
    image.decode().then(() => finish(), error => finish(error instanceof Error ? error : new Error("Gambar tidak dapat dibaca browser.")));
  });
}

function waitForMedia(element: HTMLMediaElement, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException("Export dibatalkan.", "AbortError"));
  if (element.readyState >= 2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("Media terlalu lama dimuat. Periksa format atau ukuran file."));
    }, 30_000);
    const cleanup = () => {
      window.clearTimeout(timer);
      element.removeEventListener("canplay", ready);
      element.removeEventListener("error", failed);
      signal?.removeEventListener("abort", aborted);
    };
    const ready = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error("Salah satu file media tidak dapat dibaca browser.")); };
    const aborted = () => { cleanup(); reject(new DOMException("Export dibatalkan.", "AbortError")); };
    signal?.addEventListener("abort", aborted, { once: true });
    element.addEventListener("canplay", ready, { once: true });
    element.addEventListener("error", failed, { once: true });
    element.load();
  });
}

function drawTransformed(
  context: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
  clip: BrowserExportClip
) {
  if (!sourceWidth || !sourceHeight) return;
  const fitScale = clip.fitMode === "cover"
    ? Math.max(width / sourceWidth, height / sourceHeight)
    : Math.min(width / sourceWidth, height / sourceHeight);
  const scale = fitScale * Math.max(0.1, Math.min(5, clip.transformScale ?? 1));
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  context.save();
  context.translate(
    width / 2 + (Math.max(-100, Math.min(100, clip.positionX ?? 0)) / 100) * width,
    height / 2 + (Math.max(-100, Math.min(100, clip.positionY ?? 0)) / 100) * height
  );
  context.rotate(((clip.rotation ?? 0) * Math.PI) / 180);
  context.drawImage(source, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  context.restore();
}

export async function exportBrowserVideo({
  clips,
  aspectRatio,
  mutedTracks = [],
  onProgress,
  signal
}: BrowserExportOptions): Promise<{ filename: string; mimeType: string; size: number }> {
  const visualClips = clips.filter(clip => clip.kind === "text" || (clip.kind !== "audio" && clip.src));
  const audioClips = clips.filter(clip => clip.kind === "audio" && clip.src);
  if (!clips.length || (!visualClips.length && !audioClips.length)) {
    throw new Error("Tambahkan media yang masih terhubung ke timeline sebelum export.");
  }

  const mimeType = supportedMimeType();
  if (!mimeType) throw new Error("Browser tidak menyediakan format video yang didukung untuk export.");

  if (typeof document === "undefined" || typeof requestAnimationFrame === "undefined") {
    throw new Error("Export browser membutuhkan lingkungan halaman yang aktif.");
  }

  const { width, height } = canvasSize(aspectRatio);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Canvas video tidak dapat dibuat.");

  const timelineDuration = Math.max(...clips.map(clip => clip.start + clip.duration));
  if (!Number.isFinite(timelineDuration) || timelineDuration <= 0) {
    throw new Error("Durasi timeline tidak valid.");
  }

  if (typeof canvas.captureStream !== "function") {
    throw new Error("Browser ini belum mendukung ekspor video dari canvas. Coba Chrome atau Safari versi terbaru.");
  }

  const mediaElements = new Map<string, HTMLMediaElement>();
  const imageElements = new Map<string, HTMLImageElement>();
  const AudioContextConstructor = window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (audioClips.length && !AudioContextConstructor) {
    throw new Error("Browser ini belum mendukung pemrosesan audio untuk export.");
  }
  const audioContext = audioClips.length ? new AudioContextConstructor!() : null;
  // Start/resume audio synchronously from the Export button gesture. Safari may
  // reject a later resume after asynchronous media preloading has completed.
  const audioResume = audioContext?.resume().catch(() => undefined);
  const audioDestination = audioContext?.createMediaStreamDestination() ?? null;
  const audioNodes = new Map<string, { element: HTMLMediaElement; gain: GainNode }>();
  let recorder: MediaRecorder | null = null;
  let canvasStream: MediaStream | null = null;
  let abortHandler: (() => void) | null = null;
  let frameId = 0;
  let finished = false;
  let cancelled = false;
  const throwIfAborted = () => {
    if (signal?.aborted) throw new DOMException("Export dibatalkan.", "AbortError");
  };

  const cleanup = async () => {
    cancelAnimationFrame(frameId);
    mediaElements.forEach(element => { element.pause(); element.removeAttribute("src"); element.load(); });
    imageElements.forEach(image => { image.removeAttribute("src"); });
    imageElements.clear();
    canvasStream?.getTracks().forEach(track => track.stop());
    audioDestination?.stream.getTracks().forEach(track => track.stop());
    if (recorder && recorder.state !== "inactive") recorder.stop();
    if (audioContext && audioContext.state !== "closed") await audioContext.close().catch(() => undefined);
  };

  try {
    for (const clip of visualClips) {
      throwIfAborted();
      if (clip.kind === "text") continue;
      if (clip.kind === "image") {
        const image = new Image();
        image.decoding = "async";
        image.src = clip.src;
        imageElements.set(clip.id, image);
        await waitForImage(image, signal);
        throwIfAborted();
      } else {
        const video = document.createElement("video");
        video.src = clip.src;
        video.preload = "auto";
        video.playsInline = true;
        video.muted = true;
        mediaElements.set(clip.id, video);
        await waitForMedia(video, signal);
      }
    }

    for (const clip of audioClips) {
      throwIfAborted();
      const audio = document.createElement("audio");
      audio.src = clip.src;
      audio.preload = "auto";
      mediaElements.set(clip.id, audio);
      await waitForMedia(audio, signal);
      const source = audioContext!.createMediaElementSource(audio);
      const gain = audioContext!.createGain();
      gain.gain.value = mutedTracks.includes(clip.track) ? 0 : Math.max(0, Math.min(1, clip.volume ?? 1));
      source.connect(gain);
      gain.connect(audioDestination!);
      audioNodes.set(clip.id, { element: audio, gain });
      mediaElements.set(clip.id, audio);
    }

    throwIfAborted();
    const audioIsRunning = () => audioContext?.state === "running";
    if (audioContext && !audioIsRunning()) {
      await audioResume;
      if (!audioIsRunning()) await audioContext.resume();
      if (!audioIsRunning()) throw new Error("Audio browser belum aktif. Coba mulai export lagi setelah menyentuh tombol Export.");
    }
    throwIfAborted();
    const stream = canvas.captureStream(30);
    canvasStream = stream;
    audioDestination?.stream.getAudioTracks().forEach(track => stream.addTrack(track));
    const chunks: BlobPart[] = [];
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    } catch {
      throw new Error("Browser tidak dapat memulai perekaman dengan format yang tersedia.");
    }
    const recorderDone = new Promise<Blob>((resolve, reject) => {
      recorder!.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder!.onstop = () => {
        const blob = new Blob(chunks, { type: recorder!.mimeType || mimeType || "video/webm" });
        if (!blob.size) reject(new Error("File hasil export kosong."));
        else resolve(blob);
      };
      recorder!.onerror = () => reject(new Error("Perekaman video gagal di browser."));
    });

    context.fillStyle = "#000";
    context.fillRect(0, 0, width, height);
    recorder.start(500);
    const handleAbort = () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      mediaElements.forEach(element => element.pause());
      if (recorder && recorder.state !== "inactive") recorder.stop();
    };
    abortHandler = handleAbort;
    signal?.addEventListener("abort", handleAbort, { once: true });
    if (signal?.aborted) handleAbort();
    const startedAt = performance.now();
    const render = () => {
      if (cancelled) return;
      const elapsed = (performance.now() - startedAt) / 1000;
      const time = Math.min(elapsed, timelineDuration);
      context.fillStyle = "#000";
      context.fillRect(0, 0, width, height);

      const activeVisual = visualClips
        .filter(clip => time >= clip.start && time < clip.start + clip.duration)
        .sort((a, b) => a.track - b.track || a.start - b.start);
      for (const clip of activeVisual) {
        if (clip.kind === "text") {
          const fontSize = Math.max(18, Math.min(180, clip.textSize ?? 48)) * (width / 1080) * Math.max(0.1, clip.transformScale ?? 1);
          const lines = (clip.text || "Teks baru").split("\n").slice(0, 6);
          const lineHeight = fontSize * 1.2;
          const x = width / 2 + ((clip.positionX ?? 0) / 100) * width;
          const y = height / 2 + ((clip.positionY ?? 0) / 100) * height;
          context.save();
          context.globalAlpha = Math.max(0, Math.min(1, clip.opacity ?? 1));
          context.translate(x, y);
          context.rotate(((clip.rotation ?? 0) * Math.PI) / 180);
          context.font = `600 ${fontSize}px Arial, sans-serif`;
          context.textAlign = "center";
          context.textBaseline = "middle";
          if (clip.textBackground) {
            const maxLine = Math.max(...lines.map(line => context.measureText(line).width));
            context.fillStyle = "rgba(0,0,0,.62)";
            context.fillRect(-maxLine / 2 - fontSize * .3, -(lines.length * lineHeight) / 2 - fontSize * .15, maxLine + fontSize * .6, lines.length * lineHeight + fontSize * .3);
          }
          context.fillStyle = clip.textColor || "#ffffff";
          lines.forEach((line, index) => context.fillText(line, 0, (index - (lines.length - 1) / 2) * lineHeight, width * .9));
          context.restore();
          continue;
        }
        const source = clip.kind === "image" ? imageElements.get(clip.id) : mediaElements.get(clip.id) as HTMLVideoElement | undefined;
        if (!source) continue;
        if (clip.kind === "video") {
          const video = source as HTMLVideoElement;
          const target = Math.max(0, clip.sourceIn + time - clip.start);
          if (Math.abs(video.currentTime - target) > 0.35 && Number.isFinite(video.duration)) {
            try { video.currentTime = Math.min(target, video.duration); } catch { /* Wait for decoder. */ }
          }
          if (video.paused && !video.ended) void video.play().catch(() => undefined);
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
            context.globalAlpha = Math.max(0, Math.min(1, clip.opacity ?? 1));
            drawTransformed(context, video, video.videoWidth, video.videoHeight, width, height, clip);
          }
        } else {
          const image = source as HTMLImageElement;
          context.globalAlpha = Math.max(0, Math.min(1, clip.opacity ?? 1));
          drawTransformed(context, image, image.naturalWidth, image.naturalHeight, width, height, clip);
        }
      }
      context.globalAlpha = 1;

      for (const clip of audioClips) {
        const item = audioNodes.get(clip.id);
        if (!item) continue;
        const active = time >= clip.start && time < clip.start + clip.duration && !mutedTracks.includes(clip.track);
        const target = Math.max(0, clip.sourceIn + time - clip.start);
        if (active) {
          item.gain.gain.value = Math.max(0, Math.min(1, clip.volume ?? 1));
          if (Math.abs(item.element.currentTime - target) > 0.3 && Number.isFinite(item.element.duration)) {
            try { item.element.currentTime = Math.min(target, item.element.duration); } catch { /* Metadata may not be ready. */ }
          }
          if (item.element.paused) void item.element.play().catch(() => undefined);
        } else {
          item.gain.gain.value = 0;
          if (!item.element.paused) item.element.pause();
        }
      }

      onProgress?.(Math.min(1, time / timelineDuration));
      if (time >= timelineDuration) {
        finished = true;
        mediaElements.forEach(element => element.pause());
        recorder?.stop();
        return;
      }
      frameId = requestAnimationFrame(render);
    };

    frameId = requestAnimationFrame(render);
    const blob = await recorderDone;
    signal?.removeEventListener("abort", handleAbort);
    abortHandler = null;
    if (cancelled || signal?.aborted) throw new DOMException("Export dibatalkan.", "AbortError");
    const extension = blob.type.includes("mp4") ? "mp4" : "webm";
    const filename = `ghous-cut-${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Keep the Blob URL alive long enough for mobile browsers to begin the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    onProgress?.(1);
    return { filename, mimeType: blob.type, size: blob.size };
  } finally {
    if (abortHandler) signal?.removeEventListener("abort", abortHandler);
    if (!finished && recorder && recorder.state !== "inactive") recorder.stop();
    await cleanup();
  }
}
