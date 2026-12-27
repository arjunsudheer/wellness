import { useCallback, useEffect, useRef, useState } from 'react'
import { FiMessageSquare, FiSend, FiX } from 'react-icons/fi'
import { extractApiError, fetchDailyCheckIn, sendChatMessage } from '../lib/api'
import { logError, logInfo, logWarn } from '../lib/logger'

type AIChatWindowProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onReload: () => void | Promise<void>
}

type Message = {
  id: string
  sender: 'user' | 'ai'
  text: string
}

const SESSION_STORAGE_KEY = 'motivaitor-session-id'
const LAST_CHECKIN_KEY = 'motivaitor-last-checkin-date'
const CHECKIN_POLL_MS = 60_000
const MAX_TEXTAREA_HEIGHT_PX = 192

function getOrCreateSessionId(): string {
  try {
    const existing = window.localStorage.getItem(SESSION_STORAGE_KEY)
    if (existing) return existing
    const generated = crypto.randomUUID()
    window.localStorage.setItem(SESSION_STORAGE_KEY, generated)
    return generated
  } catch {
    return 'default-session'
  }
}

export default function AIChatWindow({ open, onOpenChange, onReload }: AIChatWindowProps) {
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [isSending, setIsSending] = useState(false)
  const [sessionId] = useState<string>(() => getOrCreateSessionId())
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const onOpenChangeRef = useRef(onOpenChange)

  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    const nextHeight = Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT_PX)
    textarea.style.height = `${nextHeight}px`
    textarea.style.overflowY = textarea.scrollHeight > MAX_TEXTAREA_HEIGHT_PX ? 'auto' : 'hidden'
  }, [input, open])

  useEffect(() => {
    onOpenChangeRef.current = onOpenChange
  }, [onOpenChange])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, open])

  const checkDailyCheckIn = useCallback(async () => {
    try {
      const payload = await fetchDailyCheckIn()
      if (!payload?.available || !payload.date || !payload.response) return

      const lastShownDate = window.localStorage.getItem(LAST_CHECKIN_KEY)
      if (lastShownDate === payload.date) return

      window.localStorage.setItem(LAST_CHECKIN_KEY, payload.date)
      logInfo('web.ai-chat', `Daily check-in received for ${payload.date}`, {
        event: 'checkin.received',
        sessionId,
      })
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), sender: 'ai', text: payload.response! },
      ])
      onOpenChangeRef.current(true)
    } catch (error) {
      logWarn('web.ai-chat', `Daily check-in poll failed: ${error instanceof Error ? error.message : String(error)}`, {
        event: 'checkin.poll.failed',
        sessionId,
      })
    }
  }, [sessionId])

  useEffect(() => {
    void checkDailyCheckIn()
    const interval = window.setInterval(() => {
      void checkDailyCheckIn()
    }, CHECKIN_POLL_MS)
    return () => window.clearInterval(interval)
  }, [checkDailyCheckIn])

  const handleSend = async () => {
    const prompt = input.trim()
    if (!prompt || isSending) return

    setMessages((current) => [
      ...current,
      { id: crypto.randomUUID(), sender: 'user', text: prompt },
    ])
    setInput('')
    setIsSending(true)
    const startedAt = Date.now()
    logInfo('web.ai-chat', `Sending chat prompt (chars=${prompt.length})`, {
      event: 'chat.send',
      sessionId,
    })
    try {
      const reply = await sendChatMessage(prompt, sessionId)
      logInfo('web.ai-chat', `Chat reply received in ${Date.now() - startedAt}ms (reload=${Boolean(reply.reload)})`, {
        event: 'chat.response',
        sessionId,
      })
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), sender: 'ai', text: reply.response },
      ])
      if (reply.reload) await onReload()
    } catch (error) {
      console.error('AI chat request failed:', error)
      logError('web.ai-chat', `Chat request failed after ${Date.now() - startedAt}ms`, error, {
        event: 'chat.failed',
        sessionId,
      })
      const message = extractApiError(error, 'I could not reach your AI coach. Please try again.')
      setMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), sender: 'ai', text: message },
      ])
    } finally {
      setIsSending(false)
    }
  }

  return (
    <>
      {open && (
        <section
          aria-label="AI coach"
          className="fixed inset-y-0 right-0 z-50 flex h-dvh w-full flex-col overflow-hidden border-l border-slate-200 bg-white shadow-2xl shadow-slate-950/20 dark:border-slate-800 dark:bg-slate-900 sm:w-[25rem]"
        >
          <header className="flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                <FiMessageSquare aria-hidden="true" size={18} />
              </span>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">motivAItor</h2>
            </div>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close AI coach"
              className="flex size-9 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-50"
            >
              <FiX aria-hidden="true" size={18} />
            </button>
          </header>

          <div
            role="log"
            aria-live="polite"
            className="flex-1 space-y-3 overflow-y-auto bg-slate-50 px-4 py-4 dark:bg-slate-950/60"
          >
            {messages.length === 0 && (
              <div className="mx-auto mt-8 max-w-[16rem] text-center">
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  What’s on your mind?
                </p>
                <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-300">
                  Ask for help finding a next step, or talk through your to-do list.
                </p>
              </div>
            )}
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.sender === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <p
                  className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm leading-5 ${
                    message.sender === 'user'
                      ? 'rounded-br-md bg-emerald-700 text-white'
                      : 'rounded-bl-md bg-white text-slate-700 shadow-sm ring-1 ring-slate-100 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700'
                  }`}
                >
                  {message.text}
                </p>
              </div>
            ))}
            {isSending && (
              <p className="text-xs font-medium text-slate-500 dark:text-slate-300" role="status">
                Your coach is thinking…
              </p>
            )}
            <div ref={messagesEndRef} />
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault()
              void handleSend()
            }}
            className="flex items-end gap-2 border-t border-slate-100 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
          >
            <label className="sr-only" htmlFor="coach-message">
              Message your AI coach
            </label>
            <textarea
              ref={textareaRef}
              id="coach-message"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void handleSend()
                }
              }}
              rows={2}
              placeholder="Write a message…"
              className="max-h-48 min-h-[4.25rem] flex-1 resize-none rounded-2xl border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm leading-5 text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900 dark:focus:ring-emerald-900"
            />
            <button
              type="submit"
              disabled={!input.trim() || isSending}
              aria-label="Send message"
              className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-700 text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FiSend aria-hidden="true" size={17} />
            </button>
          </form>
        </section>
      )}

      {!open && (
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          aria-label="Open AI coach"
          aria-expanded={false}
          className="fixed bottom-4 right-4 z-50 flex size-14 items-center justify-center rounded-2xl bg-slate-900 text-white shadow-xl shadow-slate-900/20 transition hover:-translate-y-0.5 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-slate-300 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 sm:bottom-6 sm:right-6"
        >
          <FiMessageSquare aria-hidden="true" size={21} />
        </button>
      )}
    </>
  )
}
