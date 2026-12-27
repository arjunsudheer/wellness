import { API_BASE_URL } from './api'

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR'

type LogEntry = {
  source: 'frontend'
  level: LogLevel
  logger: string
  event?: string
  message: string
  sessionId?: string
  traceId?: string
  timestamp: string
}

const SESSION_STORAGE_KEY = 'motivaitor-session-id'
const LOGS_ENDPOINT = `${API_BASE_URL}/logs`
const FLUSH_DELAY_MS = 1_000
const MAX_BATCH_SIZE = 20
const MAX_MESSAGE_LENGTH = 4_000

let buffer: LogEntry[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
let globalListenersInstalled = false

function readSessionId(): string | undefined {
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY) || undefined
  } catch {
    return undefined
  }
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name
  }
  if (typeof error === 'string') {
    return error
  }
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function truncate(message: string): string {
  return message.length > MAX_MESSAGE_LENGTH
    ? `${message.slice(0, MAX_MESSAGE_LENGTH)}...(truncated)`
    : message
}

function enqueue(
  level: LogLevel,
  logger: string,
  message: string,
  options?: { event?: string; sessionId?: string; traceId?: string },
) {
  const entry: LogEntry = {
    source: 'frontend',
    level,
    logger,
    ...(options?.event ? { event: options.event } : {}),
    message: truncate(message),
    sessionId: options?.sessionId ?? readSessionId(),
    ...(options?.traceId ? { traceId: options.traceId } : {}),
    timestamp: new Date().toISOString(),
  }

  buffer.push(entry)

  if (level === 'ERROR' || buffer.length >= MAX_BATCH_SIZE) {
    flushLogs()
    return
  }

  if (flushTimer === null) {
    flushTimer = setTimeout(() => {
      flushTimer = null
      flushLogs()
    }, FLUSH_DELAY_MS)
  }
}

export function flushLogs(useBeacon = false) {
  if (flushTimer !== null) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  if (buffer.length === 0) return

  const payload = JSON.stringify({ entries: buffer })
  buffer = []

  if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([payload], { type: 'application/json' })
      if (navigator.sendBeacon(LOGS_ENDPOINT, blob)) {
        return
      }
    } catch {
      // Fall through to fetch
    }
  }

  if (typeof fetch !== 'function') return

  try {
    void fetch(LOGS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {
      // Never throw or recurse if the API is offline while shipping logs.
    })
  } catch {
    // Ignore synchronous fetch errors in restricted environments.
  }
}

export function logInfo(
  logger: string,
  message: string,
  options?: { event?: string; sessionId?: string; traceId?: string },
) {
  enqueue('INFO', logger, message, options)
}

export function logWarn(
  logger: string,
  message: string,
  options?: { event?: string; sessionId?: string; traceId?: string },
) {
  enqueue('WARN', logger, message, options)
}

export function logError(
  logger: string,
  message: string,
  error?: unknown,
  options?: { event?: string; sessionId?: string; traceId?: string },
) {
  const fullMessage = error === undefined ? message : `${message}: ${formatError(error)}`
  enqueue('ERROR', logger, fullMessage, options)
}

export function installGlobalErrorLogging() {
  if (globalListenersInstalled) return
  globalListenersInstalled = true

  window.addEventListener('error', (event) => {
    logError('web.global', event.message || 'Unhandled window error', event.error, {
      event: 'window.error',
    })
  })

  window.addEventListener('unhandledrejection', (event) => {
    logError('web.global', 'Unhandled promise rejection', event.reason, {
      event: 'unhandled.rejection',
    })
  })

  window.addEventListener('pagehide', () => {
    flushLogs(true)
  })
}
