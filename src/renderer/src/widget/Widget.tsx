import { useEffect, useRef, useState } from 'react'
import { usePostureDetection, type SignalLevels } from './usePostureDetection'
import type { BlockerStatus, StateUpdate, WidgetView } from '../../../shared/types'

const STATE_LABELS: Record<string, string> = {
  uncalibrated: 'Not calibrated',
  idle: 'No one in frame',
  good: 'Posture good',
  warning: 'Fix your posture!',
  locked: 'KEYBOARD LOCKED',
  snoozed: 'Snoozed'
}

const DEFAULT_TRIGGER_S = 3

function loadTriggerSeconds(): number {
  const raw = Number(localStorage.getItem('posture-trigger-s'))
  return raw >= 1 && raw <= 30 ? raw : DEFAULT_TRIGGER_S
}

function Meter({ label, value }: { label: string; value: number }): React.JSX.Element {
  return (
    <div className="meter">
      <span className="meter-label">{label}</span>
      <div className="meter-track sunken">
        <div
          className={`meter-fill ${value >= 1 ? 'meter-fill-alert' : ''}`}
          style={{ width: `${Math.round(Math.min(1, value) * 100)}%` }}
        />
      </div>
    </div>
  )
}

function Meters({ levels }: { levels: SignalLevels | null }): React.JSX.Element {
  return (
    <div className="meters">
      <Meter label="Slouch" value={levels?.slouch ?? 0} />
      <Meter label="Lean" value={levels?.lean ?? 0} />
      <Meter label="Tilt" value={levels?.tilt ?? 0} />
    </div>
  )
}

export function Widget(): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [cameraId, setCameraId] = useState<string | null>(
    localStorage.getItem('posture-camera')
  )
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const { status, calibrate } = usePostureDetection(videoRef, canvasRef, cameraId)
  const [machineState, setMachineState] = useState<StateUpdate>({
    state: 'uncalibrated',
    reasons: [],
    levels: null
  })
  const [blockerStatus, setBlockerStatus] = useState<BlockerStatus>('starting')
  const [view, setView] = useState<WidgetView>('small')
  const [triggerS, setTriggerS] = useState<number>(loadTriggerSeconds)

  useEffect(() => {
    window.posture.onState(setMachineState)
    window.posture.onBlockerStatus(setBlockerStatus)
    window.posture.onView(setView)
    window.posture.getBlockerStatus().then(setBlockerStatus)
    window.posture.setTriggerMs(loadTriggerSeconds() * 1000)

    const refreshCameras = (): void => {
      navigator.mediaDevices.enumerateDevices().then((devices) => {
        setCameras(devices.filter((d) => d.kind === 'videoinput'))
      })
    }
    refreshCameras()
    navigator.mediaDevices.addEventListener('devicechange', refreshCameras)
    return () => navigator.mediaDevices.removeEventListener('devicechange', refreshCameras)
  }, [])

  function selectCamera(id: string): void {
    const value = id || null
    setCameraId(value)
    if (value) localStorage.setItem('posture-camera', value)
    else localStorage.removeItem('posture-camera')
  }

  function changeTrigger(value: number): void {
    const s = Math.min(30, Math.max(1, Math.round(value)))
    setTriggerS(s)
    localStorage.setItem('posture-trigger-s', String(s))
    window.posture.setTriggerMs(s * 1000)
  }

  const stateLabel = status.calibrating
    ? 'Calibrating…'
    : STATE_LABELS[machineState.state] ?? ''
  const countdown =
    machineState.state === 'warning' && machineState.countdownMs !== undefined
      ? `Lock in ${Math.ceil(machineState.countdownMs / 1000)}s`
      : machineState.state === 'snoozed' && machineState.countdownMs !== undefined
        ? `Snooze ${Math.ceil(machineState.countdownMs / 1000)}s`
        : ''

  return (
    <div className="win95-window widget">
      <div className="title-bar">
        <span className="title-bar-text">PostureCheck.exe</span>
        <div className="title-bar-controls">
          <button
            title={view === 'large' ? 'Smaller' : 'Bigger'}
            onClick={() => window.posture.setView(view === 'large' ? 'small' : 'large')}
          >
            _
          </button>
          <button
            title={view === 'fullscreen' ? 'Restore' : 'Maximize'}
            onClick={() => window.posture.setView(view === 'fullscreen' ? 'small' : 'fullscreen')}
          >
            {'□'}
          </button>
          <button title="Quit" onClick={() => window.posture.quit()}>
            {'×'}
          </button>
        </div>
      </div>

      <div className="window-body">
        <div className="video-panel sunken">
          <video ref={videoRef} muted playsInline />
          <canvas ref={canvasRef} className="skeleton" />
          {status.loading && <div className="video-status">Loading pose model…</div>}
          {status.error && <div className="video-status">Camera error: {status.error}</div>}
        </div>

        <Meters levels={status.levels} />

        <div className="field-row">
          <label htmlFor="trigger">Lock after</label>
          <input
            id="trigger"
            type="number"
            min={1}
            max={30}
            value={triggerS}
            onChange={(e) => changeTrigger(Number(e.target.value))}
          />
          <label htmlFor="trigger">sec of bad posture</label>
        </div>

        {cameras.length > 1 && (
          <select value={cameraId ?? ''} onChange={(e) => selectCamera(e.target.value)}>
            <option value="">Default camera</option>
            {cameras.map((cam, i) => (
              <option key={cam.deviceId} value={cam.deviceId}>
                {cam.label || `Camera ${i + 1}`}
              </option>
            ))}
          </select>
        )}

        <button className="btn-95 btn-calibrate" onClick={calibrate} disabled={status.calibrating}>
          {status.calibrating ? 'Hold still…' : status.calibrated ? 'Recalibrate' : 'Calibrate'}
        </button>

        {!status.calibrated && !status.loading && (
          <div className="hint">Sit up straight, then click Calibrate to set your baseline.</div>
        )}
        {blockerStatus === 'no-permission' && (
          <div className="hint">
            Keyboard blocking needs Accessibility access.{' '}
            <button className="link" onClick={() => window.posture.openAccessibilitySettings()}>
              Open settings
            </button>
          </div>
        )}
        {blockerStatus === 'missing' && <div className="hint">Keyboard blocker offline — restarting…</div>}
      </div>

      <div className="status-bar">
        <span className={`status-bar-field grow state-${machineState.state}`}>{stateLabel}</span>
        <span className="status-bar-field">{countdown || `${triggerS}s`}</span>
      </div>
    </div>
  )
}
