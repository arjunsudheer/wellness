import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  flushLogs,
  installGlobalErrorLogging,
  logError,
  logInfo,
  logWarn,
} from './logger'

describe('logger', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    window.localStorage.clear()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
  })

  afterEach(() => {
    flushLogs()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('buffers info and warn logs and flushes after the debounce delay', () => {
    window.localStorage.setItem('motivaitor-session-id', 'sess-123')
    logInfo('web.app', 'Task created', { event: 'task.created' })
    logWarn('web.app', 'Slow response', { traceId: 'tr-1' })

    expect(fetch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)

    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(fetch).mock.calls[0]
    expect(url).toBe('http://localhost:8080/logs')
    const body = JSON.parse(String(init?.body)) as { entries: Array<Record<string, unknown>> }
    expect(body.entries).toHaveLength(2)
    expect(body.entries[0]).toMatchObject({
      source: 'frontend',
      level: 'INFO',
      logger: 'web.app',
      event: 'task.created',
      message: 'Task created',
      sessionId: 'sess-123',
    })
    expect(body.entries[1]).toMatchObject({
      level: 'WARN',
      traceId: 'tr-1',
    })
  })

  it('flushes errors immediately and formats Error, string, object, and circular values', () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular

    logError('web.app', 'Failed boom', new Error('boom'), { event: 'boom' })
    logError('web.app', 'Empty err', new Error(''))
    logError('web.app', 'Str err', 'oops')
    logError('web.app', 'Obj err', { code: 500 })
    logError('web.app', 'Circ err', circular)
    logError('web.app', 'Plain err')

    expect(fetch).toHaveBeenCalledTimes(6)
    const messages = vi.mocked(fetch).mock.calls.map(([, init]) => {
      const body = JSON.parse(String(init?.body)) as { entries: Array<{ message: string }> }
      return body.entries[0].message
    })
    expect(messages).toEqual([
      'Failed boom: boom',
      'Empty err: Error',
      'Str err: oops',
      'Obj err: {"code":500}',
      'Circ err: [object Object]',
      'Plain err',
    ])
  })

  it('truncates oversized messages, caps buffer size, and flushes at batch threshold', () => {
    logInfo('web.app', 'x'.repeat(4_100))
    vi.advanceTimersByTime(1_000)
    const truncatedBody = JSON.parse(String(vi.mocked(fetch).mock.calls[0][1]?.body)) as {
      entries: Array<{ message: string }>
    }
    expect(truncatedBody.entries[0].message).toContain('...(truncated)')

    vi.mocked(fetch).mockClear()
    for (let i = 0; i < 20; i++) {
      logInfo('web.app', `msg-${i}`)
    }
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('uses sendBeacon on flushLogs(true) and falls back to fetch when unavailable or failing', () => {
    const sendBeacon = vi.fn().mockReturnValue(true)
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon })

    logInfo('web.app', 'beacon-msg')
    flushLogs(true)
    expect(sendBeacon).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()

    sendBeacon.mockImplementation(() => {
      throw new Error('beacon failed')
    })
    logInfo('web.app', 'fallback-msg')
    flushLogs(true)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('ignores localStorage and fetch failures gracefully', () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.reject(new Error('offline'))))

    logError('web.app', 'Offline error')
    expect(fetch).toHaveBeenCalledTimes(1)

    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => {
      throw new Error('sync fail')
    }))
    logError('web.app', 'Sync error')

    vi.stubGlobal('fetch', undefined)
    logError('web.app', 'No fetch')

    getItemSpy.mockRestore()
  })

  it('installs global error, unhandledrejection, and pagehide listeners once', () => {
    const sendBeacon = vi.fn().mockReturnValue(true)
    Object.defineProperty(navigator, 'sendBeacon', { configurable: true, value: sendBeacon })

    installGlobalErrorLogging()
    installGlobalErrorLogging()

    window.dispatchEvent(new ErrorEvent('error', { message: 'Uncaught boom', error: new Error('boom') }))
    window.dispatchEvent(new ErrorEvent('error'))
    const rejectionEvent = new Event('unhandledrejection') as PromiseRejectionEvent
    Object.defineProperty(rejectionEvent, 'reason', { value: 'rejected reason' })
    window.dispatchEvent(rejectionEvent)

    logInfo('web.app', 'leaving page')
    window.dispatchEvent(new Event('pagehide'))

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(sendBeacon).toHaveBeenCalledTimes(1)
  })
})
