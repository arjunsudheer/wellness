'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { FiList, FiLogIn, FiMenu, FiPlus, FiSettings, FiTrash2, FiX } from 'react-icons/fi'

type Props = {
  todoLists: Map<number, string>
  onAddTodoList: (name: string) => Promise<boolean>
  onDeleteTodoList: (id: number) => Promise<boolean>
  onSelectToDoList: (id: number) => void
  activeList: number
  mobileMenuOpen: boolean
  onToggleMobileMenu: () => void
  settingsOpen: boolean
  onOpenSettings: () => void
}

export default function Sidebar({
  todoLists,
  onAddTodoList,
  onDeleteTodoList,
  onSelectToDoList,
  activeList,
  mobileMenuOpen,
  onToggleMobileMenu,
  settingsOpen,
  onOpenSettings,
}: Props) {
  const [showPopup, setShowPopup] = useState(false)
  const [newListName, setNewListName] = useState('')

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = newListName.trim()
    if (!name) return

    if (await onAddTodoList(name)) {
      setNewListName('')
      setShowPopup(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={onToggleMobileMenu}
        aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
        aria-expanded={mobileMenuOpen}
        className="fixed left-4 top-4 z-50 flex size-11 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-700 shadow-lg shadow-slate-900/5 transition hover:bg-slate-50 md:hidden"
      >
        {mobileMenuOpen ? <FiX aria-hidden="true" size={20} /> : <FiMenu aria-hidden="true" size={20} />}
      </button>

      {mobileMenuOpen && (
        <button
          type="button"
          onClick={onToggleMobileMenu}
          aria-label="Dismiss navigation"
          className="fixed inset-0 z-30 bg-slate-950/35 backdrop-blur-[2px] md:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[min(19rem,88vw)] flex-col border-r border-slate-200/80 bg-white px-4 pb-5 pt-5 shadow-xl shadow-slate-900/5 transition-transform duration-200 md:w-72 md:translate-x-0 md:px-5 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="mb-9 flex items-center gap-3 px-2">
          <p className="text-lg font-bold tracking-tight text-slate-900">motivAItor</p>
        </div>

        <div className="mb-3 flex items-center justify-between px-3">
          <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-slate-400">Your lists</h2>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">
            {todoLists.size}
          </span>
        </div>

        <nav aria-label="Your lists" className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {Array.from(todoLists.entries()).map(([id, name]) => (
            <div
              key={id}
              className={`group flex min-h-11 items-center gap-1 rounded-xl px-2 transition ${
                activeList === id ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              <button
                type="button"
                aria-current={activeList === id ? 'page' : undefined}
                onClick={() => onSelectToDoList(id)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 text-left text-sm font-medium"
              >
                <FiList aria-hidden="true" className="shrink-0" size={17} />
                <span className="truncate">{name}</span>
              </button>
              {id !== 0 && (
                <button
                  type="button"
                  onClick={() => void onDeleteTodoList(id)}
                  aria-label={`Delete ${name}`}
                  title={`Delete ${name}`}
                  className="flex size-9 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-100 transition hover:bg-rose-100 hover:text-rose-700 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
                >
                  <FiTrash2 aria-hidden="true" size={16} />
                </button>
              )}
            </div>
          ))}
          {todoLists.size === 0 && (
            <p className="px-3 py-4 text-sm leading-6 text-slate-500">
              Your lists will appear here when the API is connected.
            </p>
          )}
        </nav>

        <div className="mt-4 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => setShowPopup(true)}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-emerald-700 bg-emerald-700 px-4 text-sm font-semibold text-white shadow-sm transition hover:border-emerald-800 hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
          >
            <FiPlus aria-hidden="true" size={17} />
            New list
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            aria-current={settingsOpen ? 'page' : undefined}
            className={`mt-2 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100 ${settingsOpen ? 'bg-slate-100 text-slate-900' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}`}
          >
            <FiSettings aria-hidden="true" size={17} />
            Settings
          </button>
          <Link
            href="/login"
            className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold text-slate-600 transition hover:bg-emerald-50 hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-100"
          >
            <FiLogIn aria-hidden="true" size={17} />
            Sign in
          </Link>
        </div>
      </aside>

      {showPopup && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-sm sm:items-center sm:p-5"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowPopup(false)
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-list-title"
            className="w-full rounded-t-[2rem] bg-white p-6 shadow-2xl sm:max-w-md sm:rounded-[2rem] sm:p-8"
          >
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <h2 id="create-list-title" className="text-2xl font-semibold tracking-tight text-slate-900">
                  Create a list
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPopup(false)}
                aria-label="Close"
                className="flex size-10 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <FiX aria-hidden="true" size={20} />
              </button>
            </div>
            <form onSubmit={(event) => void handleSubmit(event)} className="space-y-5">
              <label className="block">
                <span className="mb-2 block text-sm font-medium text-slate-700">List name</span>
                <input
                  type="text"
                  value={newListName}
                  onChange={(event) => setNewListName(event.target.value)}
                  placeholder="For example, Personal"
                  className="min-h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 text-base outline-none transition placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100"
                  autoFocus
                  required
                />
              </label>
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setShowPopup(false)}
                  className="min-h-12 rounded-2xl px-5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-12 rounded-2xl bg-emerald-700 px-5 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
                >
                  Create list
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
