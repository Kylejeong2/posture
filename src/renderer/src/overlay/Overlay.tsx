import { useEffect, useRef, useState } from 'react'
import type { StateUpdate } from '../../../shared/types'

const GUIDES = [
  {
    key: 'slouch' as const,
    label: 'Slouch',
    fix: 'Lift the crown of your head toward the ceiling and lengthen your neck.'
  },
  {
    key: 'lean' as const,
    label: 'Leaning in',
    fix: 'Push back from the screen until your shoulders rest over your hips.'
  },
  {
    key: 'tilt' as const,
    label: 'Shoulder tilt',
    fix: 'Level your shoulders — drop the raised one and relax.'
  }
]

export function Overlay(): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [update, setUpdate] = useState<StateUpdate>({ state: 'good', reasons: [], levels: null })

  useEffect(() => {
    window.posture.onState(setUpdate)
    let stream: MediaStream | null = null
    const cameraId = localStorage.getItem('posture-camera')
    navigator.mediaDevices
      .getUserMedia({
        video: {
          width: 1280,
          height: 720,
          ...(cameraId ? { deviceId: { ideal: cameraId } } : {})
        },
        audio: false
      })
      .then((s) => {
        stream = s
        if (videoRef.current) {
          videoRef.current.srcObject = s
          videoRef.current.play()
        }
      })
      .catch(() => {
        // Widget owns the primary camera error UX; the overlay just goes without preview
      })
    return () => stream?.getTracks().forEach((t) => t.stop())
  }, [])

  const correcting = update.state === 'locked' && !update.reasons.length

  return (
    <div className="overlay">
      <div className="win95-window overlay-dialog">
        <div className="title-bar">
          <span className="title-bar-text">PostureCheck.exe — Warning</span>
        </div>
        <div className="window-body">
          <div className="dialog-banner">
            <span className="error-icon">
              <span>×</span>
            </span>
            <div>
              <div className="dialog-title">Bad posture detected. Keyboard has been disabled.</div>
              <div className={`dialog-sub ${correcting ? 'ok-text' : ''}`}>
                {correcting
                  ? 'Good — hold that. Unlocking…'
                  : 'Correct your posture to continue typing. Your mouse still works.'}
              </div>
            </div>
          </div>

          <div className={`video-panel sunken cam ${correcting ? 'cam-ok' : ''}`}>
            <video ref={videoRef} muted playsInline />
          </div>

          <fieldset className="group-box">
            <legend>How to fix it</legend>
            {GUIDES.map(({ key, label, fix }) => {
              const level = update.levels?.[key] ?? 0
              const active = level >= 1
              return (
                <div key={key} className={`guide-row ${active ? 'guide-row-active' : ''}`}>
                  <span className="guide-label">{label}</span>
                  <div className="meter-track sunken">
                    <div
                      className={`meter-fill ${active ? 'meter-fill-alert' : ''}`}
                      style={{ width: `${Math.round(Math.min(1, level) * 100)}%` }}
                    />
                  </div>
                  <span className="guide-fix">{fix}</span>
                </div>
              )
            })}
          </fieldset>

          <div className="dialog-buttons">
            <button className="btn-95" onClick={() => window.posture.snooze()}>
              Snooze for 60s
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
