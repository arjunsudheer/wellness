import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import NotFound from './NotFound'

describe('NotFound', () => {
  it('renders 404 heading and link back home', () => {
    render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'This path wandered off.' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Back to my day' })).toHaveAttribute('href', '/')
  })
})
