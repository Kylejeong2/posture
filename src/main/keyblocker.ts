import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { Writable } from 'node:stream'
import type { Readable } from 'node:stream'
import type { BlockerStatus } from '../shared/types'

/**
 * Manages the native Swift helper that swallows keyboard events via a
 * CGEventTap. Protocol: we write "block\n" / "unblock\n" to its stdin; it
 * prints "ready", "no-permission", or "auto-released" on stdout.
 *
 * Fail-open by design: if this process (or the helper) dies, the event tap
 * dies with it and the keyboard comes back.
 */
export class KeyBlocker {
  private proc: ChildProcessByStdio<Writable, Readable, null> | null = null
  private status: BlockerStatus = 'missing'
  private wantBlocking = false
  private disposed = false

  constructor(private onStatus: (status: BlockerStatus) => void) {}

  private binaryPath(): string {
    return app.isPackaged
      ? join(process.resourcesPath, 'keyblocker')
      : join(app.getAppPath(), 'native', 'keyblocker')
  }

  start(): void {
    const bin = this.binaryPath()
    if (!existsSync(bin)) {
      this.setStatus('missing')
      return
    }
    this.setStatus('starting')
    this.proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] })
    this.proc.stdout.setEncoding('utf8')
    this.proc.stdout.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        const msg = line.trim()
        if (msg === 'ready') {
          this.setStatus(this.wantBlocking ? 'blocking' : 'ready')
          if (this.wantBlocking) this.send('block')
        } else if (msg === 'no-permission') {
          this.setStatus('no-permission')
        } else if (msg === 'auto-released') {
          this.wantBlocking = false
          this.setStatus('ready')
        }
      }
    })
    this.proc.on('exit', (code) => {
      console.log('[keyblocker] helper exited with code', code)
      this.proc = null
      if (this.disposed) return
      this.setStatus('starting')
      // Restart with backoff; fail-open in the meantime
      setTimeout(() => {
        if (!this.disposed && !this.proc) this.start()
      }, 3000)
    })
  }

  block(): void {
    this.wantBlocking = true
    if (this.status === 'ready') {
      this.send('block')
      this.setStatus('blocking')
    }
  }

  unblock(): void {
    this.wantBlocking = false
    if (this.status === 'blocking') {
      this.send('unblock')
      this.setStatus('ready')
    }
  }

  getStatus(): BlockerStatus {
    return this.status
  }

  private send(cmd: string): void {
    this.proc?.stdin.write(cmd + '\n')
  }

  private setStatus(status: BlockerStatus): void {
    if (status !== this.status) console.log('[keyblocker] status:', status)
    this.status = status
    this.onStatus(status)
  }

  dispose(): void {
    this.disposed = true
    this.proc?.kill()
    this.proc = null
  }
}
