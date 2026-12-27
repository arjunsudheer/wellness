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
        { id: 1, name: 'Upcoming task', date: '2099-06-01', completed: false, status: 'Active', belongsTo: '0' },
        { id: 2, name: 'Late task', date: '2000-01-01', completed: false, status: 'Overdue', belongsTo: '0' },
        { id: 3, name: 'Finished task', date: '2099-06-01', completed: true, status: 'Completed', belongsTo: '0' },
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
    vi.mocked(axios.post).mockResolvedValue(response({ id: 2 }))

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
      return response([{ id: 3, name: 'Done task', date: '2099-06-01', completed: true, status: 'Completed', belongsTo: '0' }])
    })

    renderApp()
    await screen.findByLabelText('Task name: Done task')

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    await waitFor(() => {
      expect(axios.delete).toHaveBeenCalledWith(
        expect.stringContaining('/deleteCompletedToDoItems'),
        { params: { id: 0 } },
      )
    })

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem('motivaitor-theme')).toBe('dark')
    fireEvent.click(screen.getByRole('button', { name: 'Light' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    fireEvent.click(screen.getByRole('button', { name: 'Back to task list' }))
    expect(screen.getByRole('heading', { name: 'My Tasks' })).toBeVisible()
  })

  it('restores saved theme, handles listId fallbacks, and supports mobile menu and coach layout toggles', async () => {
    window.localStorage.setItem('motivaitor-theme', 'dark')
    window.history.pushState({}, '', '/?listId=99')
    vi.mocked(axios.get).mockImplementation(async (url, config) => {
      if (url.endsWith('/getToDoLists')) return response({ '0': 'My Tasks', '1': 'Work' })
      if (url.endsWith('/ai-chat/check-in')) return response({ available: false })
      if (config?.params?.id === 0) {
        return response([
          { id: 1, name: 'Fallback task', date: '2099-06-01', completed: false, status: 'Active', belongsTo: '0' },
        ])
      }
      return response([])
    })

    const { unmount } = renderApp()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(await screen.findByLabelText('Task name: Fallback task')).toBeInTheDocument()

    // Mobile menu toggle and AI coach panel layout toggle
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close navigation menu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open AI coach' }))
    expect(screen.getByRole('region', { name: 'AI coach' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Close AI coach' }))
    unmount()

    // Non-integer listId and missing default list 0
    window.history.pushState({}, '', '/?listId=abc')
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/getToDoLists')) return response({ '1': 'Work' })
      if (url.endsWith('/ai-chat/check-in')) return response({ available: false })
      return response([])
    })
    const second = renderApp()
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith(expect.stringContaining('/getToDoItems'), { params: { id: 0 } }))
    second.unmount()

    // Missing listId when default list 0 also does not exist
    window.history.pushState({}, '', '/?listId=99')
    renderApp()
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith(expect.stringContaining('/getToDoItems'), { params: { id: 99 } }))
    window.history.pushState({}, '', '/')
  })

  it('updates tasks, reloads when created list omits id, deletes active list, and ignores blank task submits', async () => {
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/getToDoLists')) return response({ '0': 'My Tasks', '1': 'Work' })
      if (url.endsWith('/ai-chat/check-in')) return response({ available: false })
      return response([
        { id: 10, name: 'Edit me', date: '2099-06-01', completed: false, status: 'Active', belongsTo: '1' },
        { id: 11, name: 'Leave me', date: '2099-06-01', completed: false, status: 'Active', belongsTo: '1' },
      ])
    })
    vi.mocked(axios.post).mockResolvedValue(response({}))

    renderApp()
    await screen.findByRole('button', { name: 'Work' })

    // Blank task submission is ignored, and Cancel closes modal
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    fireEvent.submit(screen.getByRole('button', { name: 'Create task' }).closest('form')!)
    expect(axios.post).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Create a task' })).not.toBeInTheDocument()

    // Add list without id triggers full reload
    fireEvent.click(screen.getByRole('button', { name: 'New list' }))
    fireEvent.change(screen.getByPlaceholderText('For example, Personal'), { target: { value: 'Reloaded' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create list' }))
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith(expect.stringContaining('/addToDoList'), { name: 'Reloaded' }))

    // Select list 1, update a task inline via completion toggle, then delete the active list
    fireEvent.click(screen.getByRole('button', { name: 'Work' }))
    await screen.findByLabelText('Task name: Edit me')
    fireEvent.click(screen.getAllByLabelText('Mark as complete')[0])
    await waitFor(() => {
      expect(axios.patch).toHaveBeenCalledWith(
        expect.stringContaining('/updateToDoItem'),
        expect.objectContaining({ id: 10, name: 'Edit me', status: 'Completed' }),
      )
    })

    fireEvent.click(screen.getByLabelText('Delete Work'))
    await waitFor(() => {
      expect(axios.delete).toHaveBeenCalledWith(expect.stringContaining('/deleteToDoList'), { params: { id: 1 } })
    })
  })

  it('surfaces error alerts when list and task mutations fail', async () => {
    vi.mocked(axios.get).mockImplementation(async (url) => {
      if (url.endsWith('/getToDoLists')) return response({ '0': 'My Tasks', '1': 'Work' })
      if (url.endsWith('/ai-chat/check-in')) return response({ available: false })
      return response([
        { id: 1, name: 'Open task', date: '2099-06-01', completed: false, status: 'Active', belongsTo: '0' },
        { id: 2, name: 'Done task', date: '2099-06-01', completed: true, status: 'Completed', belongsTo: '0' },
      ])
    })
    vi.mocked(axios.post).mockRejectedValue(new Error('fail'))
    vi.mocked(axios.patch).mockRejectedValue(new Error('fail'))
    vi.mocked(axios.delete).mockRejectedValue(new Error('fail'))

    renderApp()
    await screen.findByLabelText('Task name: Open task')

    // Create list failure
    fireEvent.click(screen.getByRole('button', { name: 'New list' }))
    fireEvent.change(screen.getByPlaceholderText('For example, Personal'), { target: { value: 'Bad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create list' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not create that list.')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    // Delete list failure
    fireEvent.click(screen.getByLabelText('Delete Work'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete that list.')

    // Clear completed failure
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not clear completed tasks.')

    // Add task failure
    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: 'Oops' } })
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2099-12-31' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create task' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your task.')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    // Update task failure
    fireEvent.click(screen.getAllByLabelText('Mark as complete')[0])
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not update your task.')
  })
})
