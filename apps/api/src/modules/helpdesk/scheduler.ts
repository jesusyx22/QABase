import type { Clock } from '../../core/clock'
import type { HelpdeskSyncCoordinator } from './sync'

export type HelpdeskScheduler = {
  start(): void
  stop(): void
  tick(): Promise<void>
}

const DEFAULT_TICK_MS = 60_000

export function createHelpdeskScheduler(options: {
  coordinator: HelpdeskSyncCoordinator
  clock: Clock
  tickMs?: number
}): HelpdeskScheduler {
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS
  let timer: ReturnType<typeof setInterval> | null = null
  let running = false

  const tick = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      const status = options.coordinator.getStatus()
      if (!status.configured || !status.autoSyncEnabled || status.authBlocked) {
        return
      }

      const nowMs = options.clock().getTime()
      const lastRunIso = status.lastFinishedAt ?? status.lastStartedAt
      if (lastRunIso) {
        const elapsedMs = nowMs - new Date(lastRunIso).getTime()
        if (elapsedMs < status.intervalMinutes * 60_000) {
          return
        }
      }

      await options.coordinator.runSync({ manual: false })
    } catch {
      // El coordinador ya persiste el estado de error y el circuit breaker.
    } finally {
      running = false
    }
  }

  return {
    start() {
      if (timer) return
      timer = setInterval(() => {
        void tick()
      }, tickMs)
      if (typeof timer.unref === 'function') {
        timer.unref()
      }
    },
    stop() {
      if (!timer) return
      clearInterval(timer)
      timer = null
    },
    tick,
  }
}
