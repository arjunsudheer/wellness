import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import axios, { type AxiosRequestHeaders, type AxiosResponse } from 'axios'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
    patch: vi.fn(),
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

function renderApp() {
  return render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  )
}

describe('App', () => {
  beforeEach(() => {
    window.localStorage.clear()
    delete document.documentElement.dataset.theme
    vi.clearAllMocks()
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/getToDoLists')) return response({ '0': 'My Tasks', '1': 'Work' })
      if (url.endsWith('/ai-chat/check-in')) return response({ available: false })
      return response([])
    })
    vi.mocked(axios.post).mockResolvedValue(response({ id: 2, name: 'Personal' }))
    vi.mocked(axios.patch).mockResolvedValue(response({}))
    vi.mocked(axios.delete).mockResolvedValue(response({ deletedCount: 1 }))
  })

  it('opens and closes the task dialog without submitting', async () => {
    renderApp()

    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    expect(await screen.findByRole('dialog', { name: 'Create a task' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Create a task' })).not.toBeInTheDocument()
    expect(axios.post).not.toHaveBeenCalled()
  })

  it('creates a task in the selected list', async () => {
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Write tests' } })
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2099-12-31' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }))

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(
        expect.stringContaining('/addToDoItem'),
        {
          name: 'Write tests',
          dueDate: '2099-12-31',
          status: 'Active',
          belongsTo: '0',
        },
      )
    })
  })

  it('groups tasks into Up next, Overdue, and Completed and shows overdue status', async () => {
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/getToDoLists')) return response({ '0': 'My Tasks' })
      if (url.endsWith('/ai-chat/check-in')) return response({ available: false })
      return response([
        { id: 1, name: 'Upcoming task', date: '2099-06-01', completed: false, belongsTo: '0' },
        { id: 2, name: 'Late task', date: '2000-01-01', completed: false, belongsTo: '0' },
        { id: 3, name: 'Finished task', date: '2099-06-01', completed: true, belongsTo: '0' },
      ])
    })

    renderApp()

    expect(await screen.findByText('You Have Overdue Tasks')).toBeVisible()
    expect(screen.getByLabelText('Task name: Upcoming task')).toBeInTheDocument()
    expect(screen.getByLabelText('Task name: Late task')).toBeInTheDocument()
    expect(screen.getByLabelText('Task name: Finished task')).toBeInTheDocument()
  })

  it('shows an error alert when the API fails to load', async () => {
    vi.mocked(axios.get).mockRejectedValue(new Error('Network down'))

    renderApp()

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not connect to your workspace')
  })

  it('creates a list using the server-generated id and deletes custom lists', async () => {
    renderApp()
    await screen.findByRole('button', { name: 'Work' })

    fireEvent.click(screen.getByRole('button', { name: 'New list' }))
    fireEvent.change(screen.getByPlaceholderText('For example, Personal'), { target: { value: 'Personal' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create list' }))

    await waitFor(() => {
      expect(axios.post).toHaveBeenCalledWith(expect.stringContaining('/addToDoList'), { name: 'Personal' })
    })
    expect(await screen.findByRole('button', { name: 'Personal' })).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Delete Work'))
    await waitFor(() => {
      expect(axios.delete).toHaveBeenCalledWith(expect.stringContaining('/deleteToDoList'), { params: { id: 1 } })
    })
  })

  it('clears completed tasks and persists theme choice in Settings', async () => {
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/getToDoLists')) return response({ '0': 'My Tasks' })
      if (url.endsWith('/ai-chat/check-in')) return response({ available: false })
      return response([{ id: 3, name: 'Done task', date: '2099-06-01', completed: true, belongsTo: '0' }])
    })

    renderApp()
    await screen.findByLabelText('Task name: Done task')

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    await waitFor(() => {
      expect(axios.delete).toHaveBeenCalledWith(expect.stringContaining('/deleteCompletedToDoItems'))
    })

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem('motivaitor-theme')).toBe('dark')
  })
})
