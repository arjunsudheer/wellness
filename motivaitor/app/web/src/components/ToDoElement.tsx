import { useEffect, useRef, useState } from 'react'
import { FiCalendar, FiCheck } from 'react-icons/fi'
import type { TaskStatusValue } from '../lib/api'

type ToDoElementProps = {
  id: number
  initialText?: string
  initialDate?: string
  completed: boolean
  status: TaskStatusValue
  onUpdate: (id: number, name: string, date: string, completed: boolean) => void
}

export default function ToDoElement({
  id,
  initialText = '',
  initialDate = '',
  completed,
  status,
  onUpdate,
}: ToDoElementProps) {
  const [text, setText] = useState(initialText)
  const [date, setDate] = useState(initialDate)
  const [isDirty, setIsDirty] = useState(false)
  const onUpdateRef = useRef(onUpdate)

  useEffect(() => {
    onUpdateRef.current = onUpdate
  }, [onUpdate])

  useEffect(() => {
    setText(initialText)
    setDate(initialDate)
    setIsDirty(false)
  }, [initialText, initialDate])

  useEffect(() => {
    if (!isDirty || completed) return
    const timeout = window.setTimeout(() => {
      onUpdateRef.current(id, text, date, completed)
      setIsDirty(false)
    }, 500)

    return () => window.clearTimeout(timeout)
  }, [completed, date, id, isDirty, text])

  const isOverdue = !completed && status === 'Overdue'

  return (
    <article
      className={`flex flex-col gap-3 rounded-2xl border px-3.5 py-3 transition sm:flex-row sm:items-center sm:gap-4 sm:px-4 ${
        completed
          ? 'border-slate-100 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900'
          : 'border-slate-200/80 bg-white hover:border-slate-300 hover:shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-500'
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          onClick={() => {
            setIsDirty(false)
            onUpdate(id, text, date, !completed)
          }}
          aria-label={completed ? 'Mark as incomplete' : 'Mark as complete'}
          className={`flex size-7 shrink-0 items-center justify-center rounded-full border transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 dark:focus-visible:ring-emerald-900 ${
            completed
              ? 'border-emerald-700 bg-emerald-700 text-white'
              : 'border-slate-300 bg-white text-transparent hover:border-emerald-600 dark:border-slate-600 dark:bg-slate-900'
          }`}
        >
          <FiCheck aria-hidden="true" size={15} strokeWidth={2.5} />
        </button>
        <input
          type="text"
          aria-label={`Task name: ${initialText}`}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setIsDirty(true)
          }}
          placeholder="Name this task"
          disabled={completed}
          className={`min-w-0 flex-1 bg-transparent py-1 text-sm font-medium outline-none placeholder:text-slate-400 ${
            completed
              ? 'text-slate-400 line-through'
              : isOverdue
                ? 'text-rose-700 dark:text-rose-300'
                : 'text-slate-800 dark:text-slate-100'
          }`}
        />
      </div>

      <label className="flex min-h-9 items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 text-xs font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-300 sm:justify-end">
        <span className="flex items-center gap-1.5">
          <FiCalendar aria-hidden="true" size={14} />
          Due
        </span>
        <input
          type="date"
          aria-label={`Due date for ${initialText}`}
          value={date}
          onChange={(event) => {
            setDate(event.target.value)
            setIsDirty(true)
          }}
          disabled={completed}
          className="max-w-[145px] bg-transparent text-xs font-medium text-slate-600 outline-none disabled:text-slate-400 dark:text-slate-200"
        />
      </label>
    </article>
  )
}
