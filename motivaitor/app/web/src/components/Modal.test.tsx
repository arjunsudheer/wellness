import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import Modal from './Modal'

describe('Modal', () => {
  it('closes on Escape, backdrop mousedown, and close button, ignoring content clicks and other keys', () => {
    const onClose = vi.fn()
    render(
      <Modal title="Sample modal" onClose={onClose}>
        <p>Modal content</p>
      </Modal>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Sample modal' })
    expect(dialog).toBeVisible()

    fireEvent.keyDown(window, { key: 'Enter' })
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.mouseDown(screen.getByText('Modal content'))
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.mouseDown(dialog.parentElement!)
    expect(onClose).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(3)
  })
})
