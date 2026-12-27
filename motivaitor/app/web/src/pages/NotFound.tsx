import { Link } from 'react-router-dom'
import { FiArrowLeft, FiCompass } from 'react-icons/fi'

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 text-center dark:bg-slate-900">
      <section className="max-w-lg">
        <div className="mx-auto mb-6 flex size-16 items-center justify-center rounded-3xl bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"><FiCompass aria-hidden="true" size={28} /></div>
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-emerald-700 dark:text-emerald-300">404 · Page not found</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight text-slate-950 dark:text-slate-50 sm:text-5xl">This path wandered off.</h1>
        <p className="mx-auto mt-4 max-w-sm text-base leading-7 text-slate-500 dark:text-slate-300">The page may have moved, or the link may be out of date. Let’s get you back on track.</p>
        <Link to="/" className="mt-8 inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-5 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 dark:focus-visible:ring-emerald-800"><FiArrowLeft aria-hidden="true" /> Back to my day</Link>
      </section>
    </main>
  )
}
