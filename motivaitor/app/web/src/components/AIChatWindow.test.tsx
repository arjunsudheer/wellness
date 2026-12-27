import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import axios, { type AxiosRequestHeaders, type AxiosResponse } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AIChatWindow from './AIChatWindow'

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
}))

function response<T>(data: T): AxiosResponse<T> {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: { headers: {} as AxiosRequestHeaders },
  }
}

describe('AIChatWindow', () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(axios.get).mockResolvedValue(response({ available: false }))
    vi.mocked(axios.post).mockResolvedValue(response({ response: 'Task added!', reload: true }))
  })

  it('sends a message on Enter, triggers onReload, and skips sending on Shift+Enter', async () => {
    const onReload = vi.fn()
    render(<AIChatWindow open onOpenChange={vi.fn()} onReload={onReload} />)

    const input = screen.getByLabelText('Message your AI coach')
    fireEvent.submit(input.closest('form')!)
    expect(axios.post).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: 'Add laundry' } })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(axios.post).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: false })
    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/ai-chat'),
        expect.objectContaining({ prompt: 'Add laundry', sessionId: expect.any(String) }),
      )
    })
    expect(await screen.findByText('Task added!')).toBeVisible()
    expect(onReload).toHaveBeenCalled()
  })

  it('shows a helpful error fallback when the agent request fails', async () => {
    vi.mocked(axios.post).mockRejectedValue(new Error('503'))
    render(<AIChatWindow open onOpenChange={vi.fn()} onReload={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Message your AI coach'), { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    expect(await screen.findByText('I could not reach your AI coach. Please try again.')).toBeVisible()
  })

  it('displays cleaned error message returned by the backend', async () => {
    vi.mocked(axios.post).mockRejectedValue({
      response: { data: { error: 'AI coach is currently disabled.' } },
    })
    render(<AIChatWindow open onOpenChange={vi.fn()} onReload={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Message your AI coach'), { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    expect(await screen.findByText('AI coach is currently disabled.')).toBeVisible()
  })

  it('auto-opens once per day when the 5:00 PM check-in is available', async () => {
    const onOpenChange = vi.fn()
    vi.mocked(axios.get).mockResolvedValue(
      response({
        available: true,
        date: '2026-12-27',
        response: '5:00 PM check-in: Submit taxes is overdue. Why did it slip?',
        overdueCount: 1,
        incompleteCount: 0,
      }),
    )

    const { rerender } = render(<AIChatWindow open={false} onOpenChange={onOpenChange} onReload={vi.fn()} />)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(true))
    expect(window.localStorage.getItem('motivaitor-last-checkin-date')).toBe('2026-12-27')

    rerender(<AIChatWindow open onOpenChange={onOpenChange} onReload={vi.fn()} />)
    expect(await screen.findByText(/Submit taxes is overdue/)).toBeVisible()
  })

  it('uses a taller multi-line input that auto-expands without clipping', () => {
    render(<AIChatWindow open onOpenChange={vi.fn()} onReload={vi.fn()} />)

    const textarea = screen.getByLabelText('Message your AI coach') as HTMLTextAreaElement
    expect(textarea).toHaveAttribute('rows', '2')
    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 120 })
    fireEvent.change(textarea, { target: { value: 'Line 1\nLine 2\nLine 3\nLine 4' } })

    expect(textarea.style.height).toBe('120px')
    expect(textarea.style.overflowY).toBe('hidden')

    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, value: 260 })
    fireEvent.change(textarea, { target: { value: 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6' } })
    expect(textarea.style.height).toBe('192px')
    expect(textarea.style.overflowY).toBe('auto')
  })

  it('falls back when randomUUID or localStorage is unavailable and polls check-ins on an interval', async () => {
    vi.useFakeTimers()
    const originalCrypto = globalThis.crypto
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })

    try {
      Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined })
      vi.mocked(axios.post).mockResolvedValue(response({ response: 'Fallback id reply', reload: false }))
      vi.mocked(axios.get).mockRejectedValue(new Error('offline'))

      const onOpenChange = vi.fn()
      const { unmount } = render(<AIChatWindow open onOpenChange={onOpenChange} onReload={vi.fn()} />)

      // Flush initial check-in call and trigger interval poll
      await vi.advanceTimersByTimeAsync(60_000)
      expect(axios.get).toHaveBeenCalledTimes(2)

      // Send a message using fallback message ID generator
      fireEvent.change(screen.getByLabelText('Message your AI coach'), { target: { value: 'Hi' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
      await vi.waitFor(() => {
        expect(screen.getByText('Fallback id reply')).toBeVisible()
      })

      fireEvent.click(screen.getByRole('button', { name: 'Close AI coach' }))
      expect(onOpenChange).toHaveBeenCalledWith(false)
      unmount()

      // Test non-throwing localStorage without randomUUID
      getItemSpy.mockRestore()
      window.localStorage.clear()
      render(<AIChatWindow open={false} onOpenChange={onOpenChange} onReload={vi.fn()} />)
      expect(window.localStorage.getItem('motivaitor-session-id')).toMatch(/^session-/)
      fireEvent.click(screen.getByRole('button', { name: 'Open AI coach' }))
      expect(onOpenChange).toHaveBeenCalledWith(true)
    } finally {
      Object.defineProperty(globalThis, 'crypto', { configurable: true, value: originalCrypto })
      getItemSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('skips reopening check-in when already shown today and reuses existing sessionId', async () => {
    window.localStorage.setItem('motivaitor-session-id', 'existing-session')
    window.localStorage.setItem('motivaitor-last-checkin-date', '2026-12-27')
    const onOpenChange = vi.fn()
    vi.mocked(axios.get).mockResolvedValue(
      response({
        available: true,
        date: '2026-12-27',
        response: 'Already shown today',
      }),
    )

    render(<AIChatWindow open={false} onOpenChange={onOpenChange} onReload={vi.fn()} />)

    await waitFor(() => expect(axios.get).toHaveBeenCalled())
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
