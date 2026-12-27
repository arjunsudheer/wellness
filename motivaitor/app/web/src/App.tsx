import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import axios from 'axios'
import {
  FiAlertCircle,
  FiArrowLeft,
  FiCheckCircle,
  FiChevronDown,
  FiClock,
  FiMoon,
  FiPlus,
  FiSun,
  FiTrash2,
  FiX,
} from 'react-icons/fi'
import AIChatWindow from './components/AIChatWindow'
import Sidebar from './components/Sidebar'
import ToDoElement from './components/ToDoElement'
import { apiUrl } from './lib/api'

type TodoElement = {
  id: number
  name: string
  date: string
  completed: boolean
  belongsTo: string
}

type TaskSectionProps = {
  title: string
  icon: ReactNode
  tasks: TodoElement[]
  emptyMessage: string
  tone: 'blue' | 'rose' | 'emerald'
  initiallyOpen: boolean
  onUpdate: (id: number, name: string, date: string, completed: boolean) => void
  parseLocalDate: (date: string) => Date
  action?: React.ReactNode
}

function isPastDate(date: string) {
  if (!date) return false
  const [year, month, day] = date.split('-').map(Number)
  const due = new Date(year, month - 1, day)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return due < today
}

function TaskSection({
  title,
  icon,
  tasks,
  emptyMessage,
  tone,
  initiallyOpen,
  onUpdate,
  parseLocalDate,
  action,
}: TaskSectionProps) {
  const tones = {
    blue: 'bg-blue-50 text-blue-700 ring-blue-100',
    rose: 'bg-rose-50 text-rose-700 ring-rose-100',
    emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-100',
  }

  return (
    <section aria-label={title}>
      <details open={initiallyOpen} className="group rounded-3xl border border-slate-200/80 bg-white shadow-sm shadow-slate-200/40">
        <summary className="flex min-h-20 cursor-pointer list-none items-center justify-between gap-3 rounded-3xl px-5 py-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 sm:px-6 [&::-webkit-details-marker]:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <span className={`flex size-10 shrink-0 items-center justify-center rounded-2xl ring-1 ${tones[tone]}`}>
              {icon}
            </span>
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-900">{title}</h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                {tasks.length}
              </span>
            </div>
          </div>
          <FiChevronDown aria-hidden="true" className="shrink-0 text-slate-500 transition-transform group-open:rotate-180" />
        </summary>
        <div className="px-5 pb-5 sm:px-6 sm:pb-6">
          {action && <div className="mb-3 flex justify-end">{action}</div>}
          {tasks.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center text-sm text-slate-500">
              {emptyMessage}
            </p>
          ) : (
            <div className="space-y-2.5">
              {tasks.map((task) => (
                <ToDoElement
                  key={task.id}
                  id={task.id}
                  initialText={task.name}
                  initialDate={task.date}
                  completed={task.completed}
                  onUpdate={onUpdate}
                  parseLocalDate={parseLocalDate}
                />
              ))}
            </div>
          )}
        </div>
      </details>
    </section>
  )
}

export default function App() {
  const [todoItems, setTodoItems] = useState<TodoElement[]>([])
  const [todoLists, setTodoLists] = useState<Map<number, string>>(new Map())
  const [activeList, setActiveList] = useState(0)
  const [showAddTaskPopup, setShowAddTaskPopup] = useState(false)
  const [newTaskName, setNewTaskName] = useState('')
  const [newTaskDate, setNewTaskDate] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [coachOpen, setCoachOpen] = useState(false)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')

  useEffect(() => {
    const savedTheme = window.localStorage.getItem('motivaitor-theme')
    if (savedTheme === 'light' || savedTheme === 'dark') {
      setTheme(savedTheme)
      document.documentElement.dataset.theme = savedTheme
    }
  }, [])

  const updateTheme = useCallback((next: 'light' | 'dark') => {
    setTheme(next)
    window.localStorage.setItem('motivaitor-theme', next)
    document.documentElement.dataset.theme = next
  }, [])

  const loadListAndTasks = useCallback(async (listId: number) => {
    setIsLoading(true)
    try {
      const [listsResponse, itemsResponse] = await Promise.all([
        axios.get<Record<string, string>>(apiUrl('/getToDoLists')),
        axios.get<TodoElement[]>(apiUrl('/getToDoItems'), { params: { id: listId } }),
      ])
      const lists = new Map<number, string>()
      Object.entries(listsResponse.data).forEach(([id, name]) => {
        lists.set(Number(id), name)
      })
      setTodoLists(lists)
      setActiveList(lists.has(listId) ? listId : lists.has(0) ? 0 : listId)
      setTodoItems(itemsResponse.data)
      setErrorMessage('')
    } catch (error) {
      console.error('Unable to load tasks:', error)
      setErrorMessage('Could not connect to your workspace. Check that the API is running, then try again.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    const requestedList = Number(new URLSearchParams(window.location.search).get('listId') ?? 0)
    void loadListAndTasks(Number.isInteger(requestedList) ? requestedList : 0)
  }, [loadListAndTasks])

  const refreshData = useCallback(() => loadListAndTasks(activeList), [activeList, loadListAndTasks])

  const parseLocalDate = useCallback((date: string) => {
    const [year, month, day] = date.split('-').map(Number)
    return new Date(year, month - 1, day)
  }, [])

  const { activeTasks, overdueTasks, completedTasks } = useMemo(
    () => ({
      activeTasks: todoItems.filter((task) => !task.completed && !isPastDate(task.date)),
      overdueTasks: todoItems.filter((task) => !task.completed && isPastDate(task.date)),
      completedTasks: todoItems.filter((task) => task.completed),
    }),
    [todoItems],
  )

  const handleAddTodoList = useCallback(
    async (name: string) => {
      try {
        const res = await axios.post<{ id: number; name: string }>(apiUrl('/addToDoList'), { name })
        const createdId = res.data?.id
        const createdName = res.data?.name ?? name
        if (typeof createdId === 'number') {
          setTodoLists((current) => new Map(current).set(createdId, createdName))
        } else {
          await loadListAndTasks(activeList)
        }
        setErrorMessage('')
        return true
      } catch (error) {
        console.error('Unable to add list:', error)
        setErrorMessage('Could not create that list. Please try again.')
        return false
      }
    },
    [activeList, loadListAndTasks],
  )

  const handleDeleteTodoList = useCallback(
    async (id: number) => {
      try {
        await axios.delete(apiUrl('/deleteToDoList'), { params: { id } })
        setTodoLists((current) => {
          const next = new Map(current)
          next.delete(id)
          return next
        })
        if (activeList === id) {
          await loadListAndTasks(0)
        } else {
          setTodoItems((current) => current.filter((item) => item.belongsTo !== String(id)))
        }
        setErrorMessage('')
        return true
      } catch (error) {
        console.error('Unable to delete list:', error)
        setErrorMessage('Could not delete that list. Please try again.')
        return false
      }
    },
    [activeList, loadListAndTasks],
  )

  const handleSelectTodoList = useCallback(
    (id: number) => {
      setMobileMenuOpen(false)
      setSettingsOpen(false)
      void loadListAndTasks(id)
    },
    [loadListAndTasks],
  )

  const handleDeleteCompleted = useCallback(async () => {
    if (completedTasks.length === 0) return
    try {
      await axios.delete(apiUrl('/deleteCompletedToDoItems'))
      setTodoItems((current) => current.filter((task) => !task.completed))
      setErrorMessage('')
    } catch (error) {
      console.error('Unable to delete completed tasks:', error)
      setErrorMessage('Could not clear completed tasks. Please try again.')
    }
  }, [completedTasks.length])

  const handleAddTask = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const name = newTaskName.trim()
      if (!name || !newTaskDate) return

      try {
        await axios.post(apiUrl('/addToDoItem'), {
          name,
          dueDate: newTaskDate,
          status: isPastDate(newTaskDate) ? 'Overdue' : 'Active',
          belongsTo: String(activeList),
        })
        setShowAddTaskPopup(false)
        setNewTaskName('')
        setNewTaskDate('')
        await loadListAndTasks(activeList)
      } catch (error) {
        console.error('Unable to add task:', error)
        setErrorMessage('Could not save your task. Please try again.')
      }
    },
    [activeList, loadListAndTasks, newTaskDate, newTaskName],
  )

  const handleUpdateTodo = useCallback(
    async (id: number, name: string, date: string, completed: boolean) => {
      try {
        await axios.patch(apiUrl('/updateToDoItem'), {
          id,
          name,
          dueDate: date,
          status: completed ? 'Completed' : isPastDate(date) ? 'Overdue' : 'Active',
        })
        setTodoItems((current) =>
          current.map((item) => (item.id === id ? { ...item, name, date, completed } : item)),
        )
        setErrorMessage('')
      } catch (error) {
        console.error('Unable to update task:', error)
        setErrorMessage('Could not update your task. Please try again.')
      }
    },
    [],
  )

  const activeListName = todoLists.get(activeList) ?? 'My Tasks'

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Sidebar
        todoLists={todoLists}
        onAddTodoList={handleAddTodoList}
        onDeleteTodoList={handleDeleteTodoList}
        onSelectToDoList={handleSelectTodoList}
        activeList={activeList}
        mobileMenuOpen={mobileMenuOpen}
        onToggleMobileMenu={() => setMobileMenuOpen((open) => !open)}
        settingsOpen={settingsOpen}
        onOpenSettings={() => {
          setMobileMenuOpen(false)
          setSettingsOpen(true)
        }}
      />

      <main className={`min-h-screen min-w-0 md:pl-72 ${coachOpen ? 'xl:pr-[25rem]' : ''}`}>
        <div className="mx-auto max-w-6xl px-4 pb-12 pt-20 sm:px-7 sm:pt-8 lg:px-10 lg:pt-10">
          {settingsOpen ? (
            <SettingsPanel theme={theme} onThemeChange={updateTheme} onBack={() => setSettingsOpen(false)} />
          ) : (
            <>
              <header className="mb-8 flex flex-wrap items-end gap-x-4 gap-y-3">
                <div className="order-1 min-w-0 flex-1 lg:max-w-[24rem] lg:flex-none">
                  <h1 className="truncate text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">
                    {activeListName}
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddTaskPopup(true)}
                  className="order-2 ml-auto inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-4 text-sm font-semibold text-white shadow-lg shadow-emerald-900/10 transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 lg:order-3 lg:px-5"
                >
                  <FiPlus aria-hidden="true" size={18} />
                  Add task
                </button>
                <div className="order-3 flex basis-full items-center gap-3 lg:order-2 lg:basis-auto lg:gap-4">
                  <TaskStatus hasOverdue={overdueTasks.length > 0} />
                </div>
              </header>

              {errorMessage && (
                <div
                  role="alert"
                  className="mb-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
                >
                  <FiAlertCircle className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="space-y-4">
                <TaskSection
                  title="Up next"
                  icon={<FiCheckCircle aria-hidden="true" />}
                  tasks={activeTasks}
                  emptyMessage={isLoading ? 'Loading your tasks…' : 'Nothing on your list yet. Add a task to get started.'}
                  tone="blue"
                  initiallyOpen
                  onUpdate={handleUpdateTodo}
                  parseLocalDate={parseLocalDate}
                />
                <TaskSection
                  title="Overdue"
                  icon={<FiClock aria-hidden="true" />}
                  tasks={overdueTasks}
                  emptyMessage="No overdue tasks."
                  tone="rose"
                  initiallyOpen={false}
                  onUpdate={handleUpdateTodo}
                  parseLocalDate={parseLocalDate}
                />
                <TaskSection
                  title="Completed"
                  icon={<FiCheckCircle aria-hidden="true" />}
                  tasks={completedTasks}
                  emptyMessage="Completed tasks will show up here."
                  tone="emerald"
                  initiallyOpen={false}
                  onUpdate={handleUpdateTodo}
                  parseLocalDate={parseLocalDate}
                  action={
                    <button
                      type="button"
                      onClick={() => void handleDeleteCompleted()}
                      disabled={completedTasks.length === 0}
                      className="inline-flex min-h-9 items-center gap-2 rounded-xl px-3 text-xs font-semibold text-slate-500 transition hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <FiTrash2 aria-hidden="true" />
                      Clear
                    </button>
                  }
                />
              </div>
            </>
          )}
        </div>
      </main>

      {showAddTaskPopup && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-sm sm:items-center sm:p-5"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowAddTaskPopup(false)
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-task-title"
            className="w-full rounded-t-[2rem] bg-white p-6 shadow-2xl shadow-slate-950/20 sm:max-w-md sm:rounded-[2rem] sm:p-8"
          >
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <h2 id="create-task-title" className="text-2xl font-semibold tracking-tight">
                  Create a task
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAddTaskPopup(false)}
                aria-label="Close"
                className="flex size-10 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <FiX aria-hidden="true" size={20} />
              </button>
            </div>
            <form onSubmit={handleAddTask} className="space-y-5">
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-slate-700">Task name</span>
                <input
                  type="text"
                  value={newTaskName}
                  onChange={(event) => setNewTaskName(event.target.value)}
                  placeholder="What would you like to do?"
                  className="min-h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 text-base outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100"
                  autoFocus
                  required
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-slate-700">Due date</span>
                <input
                  type="date"
                  value={newTaskDate}
                  onChange={(event) => setNewTaskDate(event.target.value)}
                  className="min-h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 text-base outline-none transition focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100"
                  required
                />
              </label>
              <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setShowAddTaskPopup(false)}
                  className="min-h-12 rounded-2xl px-5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-5 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
                >
                  <FiPlus aria-hidden="true" />
                  Create task
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      <AIChatWindow open={coachOpen} onOpenChange={setCoachOpen} onReload={refreshData} />
    </div>
  )
}

function TaskStatus({ hasOverdue }: { hasOverdue: boolean }) {
  return (
    <p
      role="status"
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold sm:text-sm ${
        hasOverdue ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'
      }`}
    >
      {hasOverdue ? <FiAlertCircle aria-hidden="true" /> : <FiCheckCircle aria-hidden="true" />}
      {hasOverdue ? 'You Have Overdue Tasks' : "You're on Track"}
    </p>
  )
}

type SettingsPanelProps = {
  theme: 'light' | 'dark'
  onThemeChange: (theme: 'light' | 'dark') => void
  onBack: () => void
}

function SettingsPanel({ theme, onThemeChange, onBack }: SettingsPanelProps) {
  return (
    <section>
      <header className="mb-8 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to task list"
          className="flex size-10 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100"
        >
          <FiArrowLeft aria-hidden="true" size={19} />
        </button>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950">Settings</h1>
      </header>

      <section className="max-w-2xl rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-200/30 sm:p-7">
        <h2 className="text-lg font-semibold text-slate-900">Appearance</h2>
        <p className="mt-1 text-sm text-slate-500">Choose a light or dark theme.</p>
        <div role="group" aria-label="Color theme" className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onThemeChange('light')}
            aria-pressed={theme === 'light'}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 ${theme === 'light' ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            <FiSun aria-hidden="true" size={17} /> Light
          </button>
          <button
            type="button"
            onClick={() => onThemeChange('dark')}
            aria-pressed={theme === 'dark'}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 ${theme === 'dark' ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            <FiMoon aria-hidden="true" size={17} /> Dark
          </button>
        </div>
      </section>
    </section>
  )
}
