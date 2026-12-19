'use client'

import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { FiArrowLeft, FiCheckCircle } from 'react-icons/fi'

type AuthPageProps = { mode: 'login' | 'register' }

export default function AuthPage({ mode }: AuthPageProps) {
  const [submitted, setSubmitted] = useState(false)
  const isRegister = mode === 'register'

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitted(true)
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 sm:px-6">
      <section className="w-full max-w-md rounded-[2rem] border border-slate-200/80 bg-white p-6 shadow-xl shadow-slate-200/50 sm:p-9">
        <Link href="/" className="mb-9 inline-flex items-center gap-2 text-sm font-medium text-slate-500 transition hover:text-emerald-700">
          <FiArrowLeft aria-hidden="true" /> Back to motivAItor
        </Link>
        <div className="mb-8">
          <div className="mb-5 flex size-12 items-center justify-center rounded-2xl bg-emerald-100 text-xl font-bold text-emerald-800" aria-hidden="true">m</div>
          <h1 className="text-3xl font-semibold tracking-tight text-slate-950">{isRegister ? 'Create your account' : 'Welcome back'}</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">{isRegister ? 'Create an account to get started.' : 'Sign in to your account.'}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {isRegister && <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Name</span><input autoComplete="name" name="name" type="text" required placeholder="Your name" className="min-h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 outline-none transition focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100" /></label>}
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Email</span><input autoComplete="email" name="email" type="email" required placeholder="you@example.com" className="min-h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 outline-none transition focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100" /></label>
          <label className="block"><span className="mb-2 block text-sm font-medium text-slate-700">Password</span><input autoComplete={isRegister ? 'new-password' : 'current-password'} name="password" type="password" minLength={8} required placeholder="At least 8 characters" className="min-h-12 w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 outline-none transition focus:border-emerald-500 focus:bg-white focus:ring-4 focus:ring-emerald-100" /></label>
          <button type="submit" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-5 text-sm font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200">
            {submitted && <FiCheckCircle aria-hidden="true" />}{isRegister ? 'Create account' : 'Sign in'}
          </button>
        </form>
        {submitted && <p role="status" className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm leading-5 text-amber-900">Account access is not connected yet. Your details were not sent.</p>}
        <p className="mt-7 text-center text-sm text-slate-500">
          {isRegister ? 'Already have an account?' : 'New to motivAItor?'}{' '}
          <Link href={isRegister ? '/login' : '/register'} className="font-semibold text-emerald-700 underline-offset-4 hover:underline">{isRegister ? 'Sign in' : 'Create an account'}</Link>
        </p>
      </section>
    </main>
  )
}
