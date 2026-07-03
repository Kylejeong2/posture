import { useEffect, useRef, useState } from 'react'
import { FilesetResolver, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'
import type { SignalLevels } from '../../../shared/types'

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm'
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

const NOSE = 0
const LEFT_EYE = 2
const RIGHT_EYE = 5
const LEFT_EAR = 7
const RIGHT_EAR = 8
const LEFT_SHOULDER = 11
const RIGHT_SHOULDER = 12

const SKELETON_EDGES: Array<[number, number]> = [
  [LEFT_EAR, LEFT_EYE],
  [LEFT_EYE, NOSE],
  [NOSE, RIGHT_EYE],
  [RIGHT_EYE, RIGHT_EAR],
  [LEFT_SHOULDER, RIGHT_SHOULDER],
  [NOSE, LEFT_SHOULDER],
  [NOSE, RIGHT_SHOULDER]
]

const DETECT_INTERVAL_MS = 100
const CALIBRATION_FRAMES = 25
const EMA_ALPHA = 0.35

// Thresholds relative to the calibrated baseline
const SLOUCH_RATIO = 0.78 // neck length shrinks below 78% of baseline
const LEAN_IN_RATIO = 1.22 // shoulders appear 22% wider (closer to screen)
const TILT_DELTA = 0.12 // shoulder line tilts 12% beyond baseline

interface Baseline {
  neckRatio: number
  shoulderSpan: number
  tilt: number
}

interface Metrics {
  neckRatio: number
  shoulderSpan: number
  tilt: number
}

export type { SignalLevels }

export interface DetectionStatus {
  loading: boolean
  error: string | null
  calibrated: boolean
  calibrating: boolean
  personDetected: boolean
  bad: boolean
  reasons: string[]
  levels: SignalLevels | null
}

function loadBaseline(): Baseline | null {
  const raw = localStorage.getItem('posture-baseline')
  return raw ? (JSON.parse(raw) as Baseline) : null
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}

function drawSkeleton(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  lm: NormalizedLandmark[] | undefined,
  bad: boolean
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
    canvas.width = canvas.clientWidth
    canvas.height = canvas.clientHeight
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (!lm) return

  // The video uses object-fit: cover; replicate that mapping so points align
  const scale = Math.max(canvas.width / video.videoWidth, canvas.height / video.videoHeight)
  const offsetX = (canvas.width - video.videoWidth * scale) / 2
  const offsetY = (canvas.height - video.videoHeight * scale) / 2
  const px = (p: NormalizedLandmark): [number, number] => [
    p.x * video.videoWidth * scale + offsetX,
    p.y * video.videoHeight * scale + offsetY
  ]

  const color = bad ? 'rgba(248, 113, 113, 0.9)' : 'rgba(52, 211, 153, 0.9)'
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 2

  for (const [a, b] of SKELETON_EDGES) {
    const pa = lm[a]
    const pb = lm[b]
    if (!pa || !pb || (pa.visibility ?? 1) < 0.5 || (pb.visibility ?? 1) < 0.5) continue
    const [ax, ay] = px(pa)
    const [bx, by] = px(pb)
    ctx.beginPath()
    ctx.moveTo(ax, ay)
    ctx.lineTo(bx, by)
    ctx.stroke()
  }
  for (const i of [NOSE, LEFT_EAR, RIGHT_EAR, LEFT_SHOULDER, RIGHT_SHOULDER]) {
    const p = lm[i]
    if (!p || (p.visibility ?? 1) < 0.5) continue
    const [x, y] = px(p)
    ctx.beginPath()
    ctx.arc(x, y, 3.5, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function usePostureDetection(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
  deviceId: string | null
): {
  status: DetectionStatus
  calibrate: () => void
} {
  const [status, setStatus] = useState<DetectionStatus>({
    loading: true,
    error: null,
    calibrated: loadBaseline() !== null,
    calibrating: false,
    personDetected: false,
    bad: false,
    reasons: [],
    levels: null
  })
  const calibrationSamples = useRef<Metrics[] | null>(null)

  useEffect(() => {
    let landmarker: PoseLandmarker | null = null
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setInterval> | null = null
    let smoothed: Metrics | null = null
    let baseline = loadBaseline()
    let disposed = false

    async function setup(): Promise<void> {
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: 640,
              height: 480,
              ...(deviceId ? { deviceId: { exact: deviceId } } : {})
            },
            audio: false
          })
        } catch (err) {
          if (!deviceId) throw err
          // Selected camera unplugged or unavailable: fall back to the default
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: 640, height: 480 },
            audio: false
          })
        }
        const video = videoRef.current
        if (!video || disposed) return
        video.srcObject = stream
        await video.play()

        const fileset = await FilesetResolver.forVisionTasks(WASM_URL)
        landmarker = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numPoses: 1
        })
        if (disposed) return
        setStatus((s) => ({ ...s, loading: false }))
        timer = setInterval(detect, DETECT_INTERVAL_MS)
      } catch (err) {
        setStatus((s) => ({
          ...s,
          loading: false,
          error: err instanceof Error ? err.message : String(err)
        }))
      }
    }

    function detect(): void {
      const video = videoRef.current
      if (!video || !landmarker || video.readyState < 2) return

      const result = landmarker.detectForVideo(video, performance.now())
      const lm = result.landmarks[0]
      const nose = lm?.[NOSE]
      const ls = lm?.[LEFT_SHOULDER]
      const rs = lm?.[RIGHT_SHOULDER]
      const visible =
        nose && ls && rs &&
        (nose.visibility ?? 1) > 0.5 &&
        (ls.visibility ?? 1) > 0.5 &&
        (rs.visibility ?? 1) > 0.5

      if (!visible) {
        smoothed = null
        if (canvasRef.current) drawSkeleton(canvasRef.current, video, undefined, false)
        publish({ personDetected: false, bad: false, reasons: [], levels: null })
        return
      }

      const shoulderSpan = Math.abs(ls.x - rs.x)
      const shoulderMidY = (ls.y + rs.y) / 2
      const raw: Metrics = {
        // neck length normalized by shoulder width, so it is distance-invariant
        neckRatio: shoulderSpan > 0 ? (shoulderMidY - nose.y) / shoulderSpan : 0,
        shoulderSpan,
        tilt: shoulderSpan > 0 ? Math.abs(ls.y - rs.y) / shoulderSpan : 0
      }

      smoothed = smoothed
        ? {
            neckRatio: EMA_ALPHA * raw.neckRatio + (1 - EMA_ALPHA) * smoothed.neckRatio,
            shoulderSpan: EMA_ALPHA * raw.shoulderSpan + (1 - EMA_ALPHA) * smoothed.shoulderSpan,
            tilt: EMA_ALPHA * raw.tilt + (1 - EMA_ALPHA) * smoothed.tilt
          }
        : raw

      if (calibrationSamples.current) {
        calibrationSamples.current.push(raw)
        if (calibrationSamples.current.length >= CALIBRATION_FRAMES) {
          const samples = calibrationSamples.current
          calibrationSamples.current = null
          const avg = (f: (m: Metrics) => number): number =>
            samples.reduce((sum, m) => sum + f(m), 0) / samples.length
          baseline = {
            neckRatio: avg((m) => m.neckRatio),
            shoulderSpan: avg((m) => m.shoulderSpan),
            tilt: avg((m) => m.tilt)
          }
          localStorage.setItem('posture-baseline', JSON.stringify(baseline))
          setStatus((s) => ({ ...s, calibrating: false, calibrated: true }))
        }
        if (canvasRef.current) drawSkeleton(canvasRef.current, video, lm, false)
        publish({ personDetected: true, bad: false, reasons: [], levels: null })
        return
      }

      let bad = false
      const reasons: string[] = []
      let levels: SignalLevels | null = null
      if (baseline) {
        // 0 = at baseline, 1 = at the trigger threshold
        levels = {
          slouch: clamp01(
            (baseline.neckRatio - smoothed.neckRatio) / (baseline.neckRatio * (1 - SLOUCH_RATIO))
          ),
          lean: clamp01(
            (smoothed.shoulderSpan - baseline.shoulderSpan) /
              (baseline.shoulderSpan * (LEAN_IN_RATIO - 1))
          ),
          tilt: clamp01((smoothed.tilt - baseline.tilt) / TILT_DELTA)
        }
        if (levels.slouch >= 1) reasons.push('Head is dropping — sit up straight')
        if (levels.lean >= 1) reasons.push('Leaning into the screen — sit back')
        if (levels.tilt >= 1) reasons.push('Shoulders are tilted — level out')
        bad = reasons.length > 0
      }

      if (canvasRef.current) drawSkeleton(canvasRef.current, video, lm, bad)
      publish({ personDetected: true, bad, reasons, levels })
    }

    function publish(p: {
      personDetected: boolean
      bad: boolean
      reasons: string[]
      levels: SignalLevels | null
    }): void {
      setStatus((s) => ({ ...s, ...p }))
      window.posture.report({ ...p, calibrated: baseline !== null })
    }

    setup()

    return () => {
      disposed = true
      if (timer) clearInterval(timer)
      landmarker?.close()
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [videoRef, canvasRef, deviceId])

  function calibrate(): void {
    calibrationSamples.current = []
    setStatus((s) => ({ ...s, calibrating: true }))
  }

  return { status, calibrate }
}
