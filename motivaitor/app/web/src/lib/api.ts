import axios from 'axios'

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080'

export type TaskStatusValue = 'Active' | 'Completed' | 'Overdue'

export type TodoElement = {
  id: number
  name: string
  date: string
  completed: boolean
  status: TaskStatusValue
  belongsTo: string
}

export type ToDoListRecord = {
  id: number
  name: string
}

export type CheckInPayload = {
  available: boolean
  date?: string | null
  response?: string | null
  overdueCount?: number
  incompleteCount?: number
}

export type ChatReply = {
  response: string
  reload?: boolean
}

export function apiUrl(path: string) {
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
}

export async function fetchToDoLists(): Promise<Map<number, string>> {
  const response = await axios.get<Record<string, string>>(apiUrl('/getToDoLists'))
  const lists = new Map<number, string>()
  Object.entries(response.data).forEach(([id, name]) => {
    lists.set(Number(id), name)
  })
  return lists
}

export async function fetchToDoItems(listId: number): Promise<TodoElement[]> {
  const response = await axios.get<TodoElement[]>(apiUrl('/getToDoItems'), {
    params: { id: listId },
  })
  return response.data
}

export async function createToDoList(name: string): Promise<Partial<ToDoListRecord>> {
  const response = await axios.post<ToDoListRecord>(apiUrl('/addToDoList'), { name })
  return response.data ?? {}
}

export async function deleteToDoList(id: number): Promise<void> {
  await axios.delete(apiUrl('/deleteToDoList'), { params: { id } })
}

export async function createToDoItem(payload: {
  name: string
  dueDate: string
  status: TaskStatusValue
  belongsTo: string
}): Promise<void> {
  await axios.post(apiUrl('/addToDoItem'), payload)
}

export async function updateToDoItem(payload: {
  id: number
  name: string
  dueDate: string
  status: TaskStatusValue
}): Promise<void> {
  await axios.patch(apiUrl('/updateToDoItem'), payload)
}

export async function deleteCompletedToDoItems(listId: number): Promise<void> {
  await axios.delete(apiUrl('/deleteCompletedToDoItems'), { params: { id: listId } })
}

export async function fetchDailyCheckIn(sessionId: string): Promise<CheckInPayload> {
  const response = await axios.get<CheckInPayload>(apiUrl('/ai-chat/check-in'), {
    params: { sessionId },
  })
  return response.data
}

export async function sendChatMessage(prompt: string, sessionId: string): Promise<ChatReply> {
  const response = await axios.post<ChatReply>(apiUrl('/ai-chat'), { prompt, sessionId })
  return response.data
}

export function extractApiError(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const data = (error as { response?: { data?: unknown } }).response?.data
    if (
      typeof data === 'object' &&
      data !== null &&
      'error' in data &&
      typeof (data as { error?: unknown }).error === 'string' &&
      (data as { error: string }).error.trim()
    ) {
      return (data as { error: string }).error.trim()
    }
  }
  return fallback
}
