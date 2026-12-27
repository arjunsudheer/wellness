import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import Sidebar from './Sidebar'

function renderSidebar(overrides: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  const props: Parameters<typeof Sidebar>[0] = {
    todoLists: new Map([
      [0, 'My Tasks'],
      [1, 'Work'],
    ]),
    onAddTodoList: vi.fn().mockResolvedValue(true),
    onDeleteTodoList: vi.fn().mockResolvedValue(true),
    onSelectToDoList: vi.fn(),
    activeList: 0,
    mobileMenuOpen: false,
    onToggleMobileMenu: vi.fn(),
    settingsOpen: false,
    onOpenSettings: vi.fn(),
    ...overrides,
  }
  return {
    ...render(
      <MemoryRouter>
        <Sidebar {...props} />
      </MemoryRouter>,
    ),
    props,
  }
}

describe('Sidebar', () => {
  it('renders lists, highlights the active one, and hides delete for default list 0', () => {
    renderSidebar()

    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'My Tasks' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByLabelText('Delete My Tasks')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Delete Work')).toBeInTheDocument()
  })

  it('trims new list name and closes dialog only when creation succeeds', async () => {
    const onAddTodoList = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    renderSidebar({ onAddTodoList })

    fireEvent.click(screen.getByRole('button', { name: 'New list' }))
    fireEvent.change(screen.getByLabelText('List name'), { target: { value: '  Fitness  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create list' }))

    await waitFor(() => expect(onAddTodoList).toHaveBeenCalledWith('Fitness'))
    expect(screen.getByRole('dialog', { name: 'Create a list' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Create list' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create a list' })).not.toBeInTheDocument())
  })

  it('ignores blank submissions and closes dialog via Cancel and close button', () => {
    const onAddTodoList = vi.fn()
    renderSidebar({ onAddTodoList, todoLists: new Map() })

    expect(screen.getByText(/will appear here when the API is connected/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'New list' }))
    fireEvent.change(screen.getByLabelText('List name'), { target: { value: '   ' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Create list' }).closest('form')!)
    expect(onAddTodoList).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Create a list' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'New list' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Create a list' })).not.toBeInTheDocument()
  })

  it('calls selection, deletion, mobile toggle, and settings callbacks', () => {
    const { props } = renderSidebar({ mobileMenuOpen: true })

    fireEvent.click(screen.getByRole('button', { name: 'Work' }))
    expect(props.onSelectToDoList).toHaveBeenCalledWith(1)

    fireEvent.click(screen.getByLabelText('Delete Work'))
    expect(props.onDeleteTodoList).toHaveBeenCalledWith(1)

    fireEvent.click(screen.getByRole('button', { name: 'Close navigation menu' }))
    expect(props.onToggleMobileMenu).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(props.onOpenSettings).toHaveBeenCalled()

    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument()
  })
})
