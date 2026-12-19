// Runtime validation coverage for opening and dismissing the task dialog.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import axios, { type AxiosRequestHeaders, type AxiosResponse } from 'axios'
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

describe('task dialog', () => {
  beforeEach(() => {
    vi.mocked(axios.get).mockImplementation(async (url) =>
      url.endsWith('/getToDoLists')
        ? response({ '0': 'My Tasks' })
        : response([]),
    )
    vi.mocked(axios.post).mockResolvedValue(response('created'))
  })

  it('opens from the primary action and closes without submitting', async () => {
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Add task' }))
    expect(await screen.findByRole('dialog', { name: 'Create a task' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Create a task' })).not.toBeInTheDocument()
    expect(axios.post).not.toHaveBeenCalled()
  })

  it('creates a task in the selected list', async () => {
    render(<App />)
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
})
