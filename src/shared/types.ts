export type PostureState = 'uncalibrated' | 'idle' | 'good' | 'warning' | 'locked' | 'snoozed'

/** How close each signal is to its trigger threshold: 0 = at baseline, 1 = triggering */
export interface SignalLevels {
  slouch: number
  lean: number
  tilt: number
}

export interface PostureReport {
  personDetected: boolean
  bad: boolean
  reasons: string[]
  levels: SignalLevels | null
}

export interface StateUpdate {
  state: PostureState
  /** ms remaining until lock while in 'warning', or until snooze ends while in 'snoozed' */
  countdownMs?: number
  /** why posture is currently considered bad (from the latest report) */
  reasons: string[]
  /** live signal levels for correction guidance */
  levels: SignalLevels | null
}

export type BlockerStatus = 'ready' | 'blocking' | 'no-permission' | 'missing' | 'starting'

export type WidgetView = 'small' | 'large' | 'fullscreen'
