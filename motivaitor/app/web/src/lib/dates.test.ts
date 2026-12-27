import { describe, expect, it } from 'vitest'
import { isPastDate, parseLocalDate, statusForTask } from './dates'

describe('dates', () => {
  it('parses YYYY-MM-DD strings in local time and rejects invalid values', () => {
    const parsed = parseLocalDate('2026-12-27')
    expect(parsed).not.toBeNull()
    expect(parsed?.getFullYear()).toBe(2026)
    expect(parsed?.getMonth()).toBe(11)
    expect(parsed?.getDate()).toBe(27)

    expect(parseLocalDate('')).toBeNull()
    expect(parseLocalDate('invalid')).toBeNull()
  })

  it('detects past dates and derives task status', () => {
    expect(isPastDate('')).toBe(false)
    expect(isPastDate('invalid')).toBe(false)
    expect(isPastDate('2000-01-01')).toBe(true)
    expect(isPastDate('2099-12-31')).toBe(false)
    expect(statusForTask(true, '2000-01-01')).toBe('Completed')
    expect(statusForTask(false, '2000-01-01')).toBe('Overdue')
    expect(statusForTask(false, '2099-12-31')).toBe('Active')
  })
})
