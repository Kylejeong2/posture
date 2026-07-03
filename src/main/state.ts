import type { PostureReport, PostureState, StateUpdate } from '../shared/types'

const DEFAULT_BAD_TRIGGER_MS = 3_000
const GOOD_RELEASE_MS = 2_000
const SNOOZE_MS = 60_000
const REPORT_TIMEOUT_MS = 3_000
const MAX_LOCK_MS = 120_000

/**
 * Posture state machine. Fed by camera reports from the widget renderer,
 * emits state transitions that drive the overlay and the keyboard blocker.
 *
 * uncalibrated -> reports flow but never lock
 * idle         -> no person in frame (or camera stalled); never lock
 * good         -> sitting well
 * warning      -> bad posture, counting down to lock
 * locked       -> keyboard blocked + overlay shown until posture is good again
 * snoozed      -> user clicked snooze; no locking until it expires
 */
export class PostureStateMachine {
  private state: PostureState = 'uncalibrated'
  private badSince: number | null = null
  private goodSince: number | null = null
  private lockedAt: number | null = null
  private snoozeUntil = 0
  private lastReportAt = 0
  private lastReasons: string[] = []
  private lastLevels: StateUpdate['levels'] = null
  private badTriggerMs = DEFAULT_BAD_TRIGGER_MS
  private timer: NodeJS.Timeout

  constructor(private onChange: (update: StateUpdate) => void) {
    this.timer = setInterval(() => this.tick(), 250)
  }

  report(r: PostureReport & { calibrated: boolean }): void {
    this.lastReportAt = Date.now()
    this.lastReasons = r.reasons
    this.lastLevels = r.levels

    if (!r.calibrated) {
      this.transition('uncalibrated')
      return
    }
    if (!r.personDetected) {
      this.badSince = null
      this.goodSince = null
      // Never keep the keyboard locked when we can't see the user
      this.transition('idle')
      return
    }

    const now = Date.now()
    if (now < this.snoozeUntil) {
      this.transition('snoozed')
      return
    }

    if (r.bad) {
      this.goodSince = null
      if (this.state === 'locked') return
      if (this.badSince === null) this.badSince = now
      if (now - this.badSince >= this.badTriggerMs) {
        this.lockedAt = now
        this.transition('locked')
      } else {
        this.transition('warning')
      }
    } else {
      this.badSince = null
      if (this.state === 'locked') {
        if (this.goodSince === null) this.goodSince = now
        if (now - this.goodSince >= GOOD_RELEASE_MS) {
          this.transition('good')
        }
      } else {
        this.goodSince = null
        this.transition('good')
      }
    }
  }

  setBadTriggerMs(ms: number): void {
    this.badTriggerMs = Math.min(30_000, Math.max(1_000, ms))
  }

  snooze(): void {
    this.snoozeUntil = Date.now() + SNOOZE_MS
    this.badSince = null
    this.goodSince = null
    this.transition('snoozed')
  }

  private tick(): void {
    const now = Date.now()
    // Camera stalled or renderer gone: fail open
    if (this.lastReportAt && now - this.lastReportAt > REPORT_TIMEOUT_MS && this.state !== 'idle') {
      this.badSince = null
      this.goodSince = null
      this.transition('idle')
      return
    }
    // Backstop: never hold the lock longer than MAX_LOCK_MS in one stretch
    if (this.state === 'locked' && this.lockedAt && now - this.lockedAt > MAX_LOCK_MS) {
      this.snooze()
      return
    }
    // Snooze expiry + live countdowns/guidance need periodic re-emits
    if (this.state === 'snoozed' && now >= this.snoozeUntil) {
      this.transition('good')
    } else if (this.state === 'warning' || this.state === 'snoozed' || this.state === 'locked') {
      this.emit()
    }
  }

  private transition(next: PostureState): void {
    const changed = next !== this.state
    this.state = next
    if (next !== 'locked') this.lockedAt = null
    if (changed) this.emit()
  }

  private emit(): void {
    const now = Date.now()
    let countdownMs: number | undefined
    if (this.state === 'warning' && this.badSince !== null) {
      countdownMs = Math.max(0, this.badTriggerMs - (now - this.badSince))
    } else if (this.state === 'snoozed') {
      countdownMs = Math.max(0, this.snoozeUntil - now)
    }
    this.onChange({
      state: this.state,
      countdownMs,
      reasons: this.lastReasons,
      levels: this.lastLevels
    })
  }

  dispose(): void {
    clearInterval(this.timer)
  }
}
