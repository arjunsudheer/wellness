import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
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
} from 'react-icons/fi'
import AIChatWindow from './components/AIChatWindow'
import Modal from './components/Modal'
import Sidebar from './components/Sidebar'
import ToDoElement from './components/ToDoElement'
import {
  createToDoItem,
  createToDoList,
  deleteCompletedToDoItems,
  deleteToDoList,
  fetchToDoItems,
  fetchToDoLists,
  updateToDoItem,
  type TodoElement,
} from './lib/api'
import { statusForTask } from './lib/dates'
import { logError, logInfo } from './lib/logger'

type TaskSectionProps = {
  title: string
  icon: ReactNode
  tasks: TodoElement[]
  emptyMessage: string
  tone: 'blue' | 'rose' | 'emerald'
  initiallyOpen: boolean
  onUpdate: (id: number, name: string, date: string, completed: boolean) => void
  action?: ReactNode
}

function TaskSection({
  title,
  icon,
  tasks,
  emptyMessage,
  tone,
  initiallyOpen,
  onUpdate,
  action,
}: TaskSectionProps) {
  const tones = {
    blue: 'bg-blue-50 text-blue-700 ring-blue-100 dark:bg-blue-950 dark:text-blue-300 dark:ring-blue-900',
    rose: 'bg-rose-50 text-rose-700 ring-rose-100 dark:bg-rose-950 dark:text-rose-300 dark:ring-rose-900',
    emerald:
      'bg-emerald-50 text-emerald-700 ring-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900',
  }

  return (
    <section aria-label={title}>
      <details
        open={initiallyOpen}
        className="group rounded-3xl border border-slate-200/80 bg-white shadow-sm shadow-slate-200/40 dark:border-slate-800 dark:bg-slate-900 dark:shadow-none"
      >
        <summary className="flex min-h-20 cursor-pointer list-none items-center justify-between gap-3 rounded-3xl px-5 py-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 dark:focus-visible:ring-emerald-900 sm:px-6 [&::-webkit-details-marker]:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <span className={`flex size-10 shrink-0 items-center justify-center rounded-2xl ring-1 ${tones[tone]}`}>
              {icon}
            </span>
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                {title}
              </h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {tasks.length}
              </span>
            </div>
          </div>
          <FiChevronDown aria-hidden="true" className="shrink-0 text-slate-500 transition-transform group-open:rotate-180 dark:text-slate-300" />
        </summary>
        <div className="px-5 pb-5 sm:px-6 sm:pb-6">
          {action && <div className="mb-3 flex justify-end">{action}</div>}
          {tasks.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-300">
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
                  status={task.status}
                  onUpdate={onUpdate}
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
    logInfo('web.app', `Theme changed to ${next}`, { event: 'theme.change' })
  }, [])

  const loadListAndTasks = useCallback(async (listId: number) => {
    setIsLoading(true)
    try {
      const [lists, requestedItems] = await Promise.all([
        fetchToDoLists(),
        fetchToDoItems(listId),
      ])
      const resolvedListId = lists.has(listId) ? listId : 0
      const items = resolvedListId === listId ? requestedItems : await fetchToDoItems(resolvedListId)
      setTodoLists(lists)
      setActiveList(resolvedListId)
      setTodoItems(items)
      setErrorMessage('')
    } catch (error) {
      console.error('Unable to load tasks:', error)
      logError('web.app', `Unable to load listId=${listId}`, error, { event: 'tasks.load.failed' })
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

  const { activeTasks, overdueTasks, completedTasks } = useMemo(
    () => ({
      activeTasks: todoItems.filter((task) => task.status === 'Active'),
      overdueTasks: todoItems.filter((task) => task.status === 'Overdue'),
      completedTasks: todoItems.filter((task) => task.status === 'Completed'),
    }),
    [todoItems],
  )

  const handleAddTodoList = useCallback(async (name: string) => {
    try {
      const created = await createToDoList(name)
      setTodoLists((current) => new Map(current).set(created.id, created.name))
      setErrorMessage('')
      logInfo('web.app', `Created list id=${created.id} name='${created.name}'`, { event: 'list.created' })
      return true
    } catch (error) {
      console.error('Unable to add list:', error)
      logError('web.app', `Unable to create list '${name}'`, error, { event: 'list.create.failed' })
      setErrorMessage('Could not create that list. Please try again.')
      return false
    }
  }, [])

  const handleDeleteTodoList = useCallback(
    async (id: number) => {
      try {
        await deleteToDoList(id)
        setTodoLists((current) => {
          const next = new Map(current)
          next.delete(id)
          return next
        })
        if (activeList === id) {
          await loadListAndTasks(0)
        } else {
          setTodoItems((current) => current.filter((item) => item.belongsTo !== id))
        }
        setErrorMessage('')
        logInfo('web.app', `Deleted list id=${id}`, { event: 'list.deleted' })
        return true
      } catch (error) {
        console.error('Unable to delete list:', error)
        logError('web.app', `Unable to delete list id=${id}`, error, { event: 'list.delete.failed' })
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
    try {
      await deleteCompletedToDoItems(activeList)
      setTodoItems((current) => current.filter((task) => task.status !== 'Completed'))
      setErrorMessage('')
      logInfo('web.app', `Cleared completed tasks in listId=${activeList}`, { event: 'tasks.completed.cleared' })
    } catch (error) {
      console.error('Unable to delete completed tasks:', error)
      logError('web.app', `Unable to delete completed tasks in listId=${activeList}`, error, {
        event: 'tasks.clear.failed',
      })
      setErrorMessage('Could not clear completed tasks. Please try again.')
    }
  }, [activeList])

  const handleAddTask = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const name = newTaskName.trim()
      if (!name || !newTaskDate) return

      try {
        await createToDoItem({
          name,
          dueDate: newTaskDate,
          status: statusForTask(false, newTaskDate),
          belongsTo: activeList,
        })
        setShowAddTaskPopup(false)
        setNewTaskName('')
        setNewTaskDate('')
        logInfo('web.app', `Created task '${name}' due=${newTaskDate} listId=${activeList}`, {
          event: 'task.created',
        })
        await loadListAndTasks(activeList)
      } catch (error) {
        console.error('Unable to add task:', error)
        logError('web.app', `Unable to create task '${name}'`, error, { event: 'task.create.failed' })
        setErrorMessage('Could not save your task. Please try again.')
      }
    },
    [activeList, loadListAndTasks, newTaskDate, newTaskName],
  )

  const handleUpdateTodo = useCallback(
    async (id: number, name: string, date: string, completed: boolean) => {
      try {
        const nextStatus = statusForTask(completed, date)
        await updateToDoItem({
          id,
          name,
          dueDate: date,
          status: nextStatus,
        })
        setTodoItems((current) =>
          current.map((item) =>
            item.id === id ? { ...item, name, date, status: nextStatus } : item,
          ),
        )
        setErrorMessage('')
        logInfo('web.app', `Updated task id=${id} status=${nextStatus} due=${date}`, {
          event: 'task.updated',
        })
      } catch (error) {
        console.error('Unable to update task:', error)
        logError('web.app', `Unable to update task id=${id}`, error, { event: 'task.update.failed' })
        setErrorMessage('Could not update your task. Please try again.')
      }
    },
    [],
  )

  const activeListName = todoLists.get(activeList) ?? 'My Tasks'

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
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
                  <h1 className="truncate text-3xl font-semibold tracking-tight text-slate-950 dark:text-slate-50 sm:text-4xl">
                    {activeListName}
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddTaskPopup(true)}
                  className="order-2 ml-auto inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-4 text-sm font-semibold text-white shadow-lg shadow-emerald-900/10 transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 dark:focus-visible:ring-emerald-900 lg:order-3 lg:px-5"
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
                  className="mb-6 flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/70 dark:text-rose-200"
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
                />
                <TaskSection
                  title="Overdue"
                  icon={<FiClock aria-hidden="true" />}
                  tasks={overdueTasks}
                  emptyMessage="No overdue tasks."
                  tone="rose"
                  initiallyOpen={false}
                  onUpdate={handleUpdateTodo}
                />
                <TaskSection
                  title="Completed"
                  icon={<FiCheckCircle aria-hidden="true" />}
                  tasks={completedTasks}
                  emptyMessage="Completed tasks will show up here."
                  tone="emerald"
                  initiallyOpen={false}
                  onUpdate={handleUpdateTodo}
                  action={
                    <button
                      type="button"
                      onClick={() => void handleDeleteCompleted()}
                      disabled={completedTasks.length === 0}
                      className="inline-flex min-h-9 items-center gap-2 rounded-xl px-3 text-xs font-semibold text-slate-500 transition hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:bg-rose-950 dark:hover:text-rose-300"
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
        <Modal
          title="Create a task"
          onClose={() => setShowAddTaskPopup(false)}
        >
          <form onSubmit={handleAddTask} className="space-y-5">
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">
                Task name
              </span>
              <input
                type="text"
                value={newTaskName}
                onChange={(event) => setNewTaskName(event.target.value)}
                placeholder="What would you like to do?"
                className="min-h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 text-base text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900 dark:focus:ring-emerald-900"
                autoFocus
                required
              />
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">
                Due date
              </span>
              <input
                type="date"
                value={newTaskDate}
                onChange={(event) => setNewTaskDate(event.target.value)}
                className="min-h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 text-base text-slate-900 outline-none transition focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900 dark:focus:ring-emerald-900"
                required
              />
            </label>
            <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setShowAddTaskPopup(false)}
                className="min-h-12 rounded-2xl px-5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-5 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 dark:focus-visible:ring-emerald-900"
              >
                <FiPlus aria-hidden="true" />
                Create task
              </button>
            </div>
          </form>
        </Modal>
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
        hasOverdue
          ? 'bg-rose-50 text-rose-800 dark:bg-rose-950 dark:text-rose-200'
          : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200'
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
          className="flex size-10 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-50 dark:focus-visible:ring-emerald-900"
        >
          <FiArrowLeft aria-hidden="true" size={19} />
        </button>
        <h1 className="text-3xl font-semibold tracking-tight text-slate-950 dark:text-slate-50">
          Settings
        </h1>
      </header>

      <section className="max-w-2xl rounded-3xl border border-slate-200/80 bg-white p-5 shadow-sm shadow-slate-200/30 dark:border-slate-800 dark:bg-slate-900 dark:shadow-none sm:p-7">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">Appearance</h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-300">
          Choose a light or dark theme.
        </p>
        <div role="group" aria-label="Color theme" className="mt-5 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onThemeChange('light')}
            aria-pressed={theme === 'light'}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 dark:focus-visible:ring-emerald-900 ${
              theme === 'light'
                ? 'border-emerald-700 bg-emerald-700 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <FiSun aria-hidden="true" size={17} /> Light
          </button>
          <button
            type="button"
            onClick={() => onThemeChange('dark')}
            aria-pressed={theme === 'dark'}
            className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 dark:focus-visible:ring-emerald-900 ${
              theme === 'dark'
                ? 'border-emerald-700 bg-emerald-700 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <FiMoon aria-hidden="true" size={17} /> Dark
          </button>
        </div>
      </section>
    </section>
  )
}
