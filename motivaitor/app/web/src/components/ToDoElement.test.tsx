import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ToDoElement from './ToDoElement'

const parseLocalDate = (date: string) => {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day)
}

describe('ToDoElement', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('debounces inline task name edits by 500ms', () => {
    const onUpdate = vi.fn()
    render(
      <ToDoElement
        id={1}
        initialText="Initial task"
        initialDate="2099-01-01"
        completed={false}
        onUpdate={onUpdate}
        parseLocalDate={parseLocalDate}
      />,
    )

    fireEvent.change(screen.getByLabelText('Task name: Initial task'), {
      target: { value: 'Updated task' },
    })

    act(() => {
      vi.advanceTimersByTime(499)
    })
    expect(onUpdate).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(onUpdate).toHaveBeenCalledWith(1, 'Updated task', '2099-01-01', false)
  })

  it('cancels pending debounce when toggling completion immediately', () => {
    const onUpdate = vi.fn()
    render(
      <ToDoElement
        id={2}
        initialText="Finish report"
        initialDate="2099-01-01"
        completed={false}
        onUpdate={onUpdate}
        parseLocalDate={parseLocalDate}
      />,
    )

    fireEvent.change(screen.getByLabelText('Task name: Finish report'), {
      target: { value: 'Finish final report' },
    })
    fireEvent.click(screen.getByLabelText('Mark as complete'))

    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onUpdate).toHaveBeenCalledWith(2, 'Finish final report', '2099-01-01', true)

    act(() => {
      vi.advanceTimersByTime(600)
    })
    expect(onUpdate).toHaveBeenCalledTimes(1)
  })

  it('disables inputs when completed and highlights overdue tasks', () => {
    const { rerender } = render(
      <ToDoElement
        id={3}
        initialText="Past due"
        initialDate="2000-01-01"
        completed={false}
        onUpdate={vi.fn()}
        parseLocalDate={parseLocalDate}
      />,
    )

    expect(screen.getByLabelText('Task name: Past due')).toHaveClass('text-rose-700')

    rerender(
      <ToDoElement
        id={3}
        initialText="Past due"
        initialDate="2000-01-01"
        completed={true}
        onUpdate={vi.fn()}
        parseLocalDate={parseLocalDate}
      />,
    )

    expect(screen.getByLabelText('Task name: Past due')).toBeDisabled()
    expect(screen.getByLabelText('Due date for Past due')).toBeDisabled()
  })
})
