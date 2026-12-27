import axios, { type AxiosRequestHeaders, type AxiosResponse } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  apiUrl,
  createToDoList,
  extractApiError,
  updateToDoItem,
} from './api'

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}))

function ok<T>(data: T): AxiosResponse<T> {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config: { headers: {} as AxiosRequestHeaders },
  }
}

describe('api helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('builds API URLs with or without leading slash', () => {
    expect(apiUrl('/getToDoLists')).toBe('http://localhost:8080/getToDoLists')
    expect(apiUrl('getToDoLists')).toBe('http://localhost:8080/getToDoLists')
  })

  it('returns an empty object when createToDoList receives empty response data', async () => {
    vi.mocked(axios.post).mockResolvedValue(ok(undefined))

    await expect(createToDoList('Personal')).resolves.toEqual({})
  })

  it('sends PATCH payload in updateToDoItem', async () => {
    vi.mocked(axios.patch).mockResolvedValue(ok({}))

    await updateToDoItem({
      id: 4,
      name: 'Ship tests',
      dueDate: '2099-05-01',
      status: 'Active',
    })

    expect(axios.patch).toHaveBeenCalledWith(
      'http://localhost:8080/updateToDoItem',
      {
        id: 4,
        name: 'Ship tests',
        dueDate: '2099-05-01',
        status: 'Active',
      },
    )
  })

  it('extracts backend error messages and falls back on malformed shapes', () => {
    expect(extractApiError({ response: { data: { error: '  Boom  ' } } }, 'Fallback')).toBe('Boom')
    expect(extractApiError({ response: { data: { error: '   ' } } }, 'Fallback')).toBe('Fallback')
    expect(extractApiError(new Error('network'), 'Fallback')).toBe('Fallback')
    expect(extractApiError(null, 'Fallback')).toBe('Fallback')
  })
})
