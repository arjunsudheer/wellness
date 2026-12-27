import { useEffect, useId, type ReactNode } from 'react'
import { FiX } from 'react-icons/fi'

type ModalProps = {
  title: string
  onClose: () => void
  zIndexClassName?: string
  children: ReactNode
}

export default function Modal({
  title,
  onClose,
  zIndexClassName = 'z-40',
  children,
}: ModalProps) {
  const titleId = useId()

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  return (
    <div
      className={`fixed inset-0 ${zIndexClassName} flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-sm sm:items-center sm:p-5`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full rounded-t-[2rem] bg-white p-6 shadow-2xl shadow-slate-950/20 dark:bg-slate-900 sm:max-w-md sm:rounded-[2rem] sm:p-8"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <h2
            id={titleId}
            className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-10 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-50"
          >
            <FiX aria-hidden="true" size={20} />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}
