import type { TaskStatusValue } from './api'

export function parseLocalDate(date: string): Date | null {
  if (!date) return null
  const [year, month, day] = date.split('-').map(Number)
  if (!year || !month || !day) return null
  return new Date(year, month - 1, day)
}

export function isPastDate(date: string): boolean {
  const due = parseLocalDate(date)
  if (!due) return false
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return due < today
}

export function statusForTask(completed: boolean, date: string): TaskStatusValue {
  if (completed) return 'Completed'
  return isPastDate(date) ? 'Overdue' : 'Active'
}
