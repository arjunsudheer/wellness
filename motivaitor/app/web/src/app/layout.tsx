import type { Metadata } from 'next'
import '../index.css'
import ThemeInitializer from './ThemeInitializer'

export const metadata: Metadata = {
  title: 'motivAItor',
  description: 'Task lists and planning for your day.',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body>
        <ThemeInitializer />
        {children}
      </body>
    </html>
  )
}
