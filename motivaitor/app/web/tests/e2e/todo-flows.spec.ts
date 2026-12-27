import { expect, test } from '@playwright/test'

type MockItem = {
  id: number
  name: string
  date: string
  status: 'Active' | 'Completed' | 'Overdue'
  belongsTo: number
}

const isLiveApi = process.env.E2E_LIVE_API === '1'

test.describe('motivAItor CRUD and AI coach flows', () => {
  let lists: Record<number, string>
  let items: MockItem[]
  let nextListId: number
  let nextItemId: number
  let createdLiveGroups: string[]

  test.beforeEach(async ({ page }) => {
    createdLiveGroups = []
    if (isLiveApi) return

    lists = { 0: 'My Tasks' }
    items = []
    nextListId = 1
    nextItemId = 1

    await page.route('http://localhost:8080/**', async (route) => {
      const request = route.request()
      const url = new URL(request.url())

      if (url.pathname === '/getToDoLists') {
        await route.fulfill({ json: lists })
        return
      }
      if (url.pathname === '/getToDoItems') {
        const groupId = url.searchParams.get('id')
        const filtered = groupId ? items.filter((item) => item.belongsTo === Number(groupId)) : items
        await route.fulfill({ json: filtered })
        return
      }
      if (url.pathname === '/addToDoList' && request.method() === 'POST') {
        const body = request.postDataJSON() as { name: string }
        const id = nextListId++
        lists[id] = body.name
        await route.fulfill({ status: 201, json: { id, name: body.name } })
        return
      }
      if (url.pathname === '/deleteToDoList' && request.method() === 'DELETE') {
        const id = Number(url.searchParams.get('id'))
        delete lists[id]
        items = items.filter((item) => item.belongsTo !== id)
        await route.fulfill({ status: 200, body: 'Deleted' })
        return
      }
      if (url.pathname === '/addToDoItem' && request.method() === 'POST') {
        const body = request.postDataJSON() as {
          name: string
          dueDate: string
          status: MockItem['status']
          belongsTo: number
        }
        const created: MockItem = {
          id: nextItemId++,
          name: body.name,
          date: body.dueDate,
          status: body.status,
          belongsTo: Number(body.belongsTo),
        }
        items.push(created)
        await route.fulfill({ status: 201, json: created })
        return
      }
      if (url.pathname === '/updateToDoItem' && request.method() === 'PATCH') {
        const body = request.postDataJSON() as {
          id: number
          name: string
          dueDate: string
          status: string
        }
        items = items.map((item) =>
          item.id === Number(body.id)
            ? {
                ...item,
                name: body.name,
                date: body.dueDate,
                status: body.status as MockItem['status'],
              }
            : item,
        )
        const updated = items.find((item) => item.id === Number(body.id))
        await route.fulfill({ status: 200, json: updated ?? {} })
        return
      }
      if (url.pathname === '/deleteCompletedToDoItems' && request.method() === 'DELETE') {
        const groupId = url.searchParams.get('id')
        const before = items.length
        items = items.filter(
          (item) => !(item.status === 'Completed' && (!groupId || item.belongsTo === Number(groupId))),
        )
        await route.fulfill({ status: 200, json: { deletedCount: before - items.length } })
        return
      }
      if (url.pathname === '/ai-chat/check-in') {
        await route.fulfill({ json: { available: false } })
        return
      }
      if (url.pathname === '/ai-chat' && request.method() === 'POST') {
        items.push({
          id: nextItemId++,
          name: 'Coach-suggested step',
          date: '2099-01-15',
          status: 'Active',
          belongsTo: 0,
        })
        await route.fulfill({
          status: 200,
          json: { response: 'I added Coach-suggested step to your list.', reload: true },
        })
        return
      }

      await route.fulfill({ status: 200, body: 'OK' })
    })
  })

  test.afterEach(async ({ page }) => {
    if (!isLiveApi || createdLiveGroups.length === 0) return
    const nav = page.getByRole('navigation', { name: 'Your lists' })
    for (const name of createdLiveGroups) {
      const btn = nav.getByLabel(`Delete ${name}`)
      if (await btn.isVisible().catch(() => false)) {
        await btn.click()
      }
    }
  })

  async function createAndSelectGroup(page: import('@playwright/test').Page) {
    const groupName = `Test Project ${Date.now()}`
    createdLiveGroups.push(groupName)
    await page.getByRole('button', { name: 'New list' }).click()
    await page.getByPlaceholder('For example, Personal').fill(groupName)
    await page.getByRole('button', { name: 'Create list' }).click()
    const nav = page.getByRole('navigation', { name: 'Your lists' })
    await expect(nav.getByText(groupName)).toBeVisible()
    await nav.getByText(groupName).click()
    return groupName
  }

  test('loads the default My Tasks list and hides its delete button', async ({ page }) => {
    await page.goto('/')
    const nav = page.getByRole('navigation', { name: 'Your lists' })
    await expect(nav.getByText('My Tasks')).toBeVisible()
    await expect(nav.getByLabel('Delete My Tasks')).toHaveCount(0)
  })

  test('creates, selects, and deletes a custom list', async ({ page }) => {
    await page.goto('/')
    const groupName = await createAndSelectGroup(page)
    const nav = page.getByRole('navigation', { name: 'Your lists' })
    await nav.getByLabel(`Delete ${groupName}`).click()
    createdLiveGroups = []
    await expect(nav.getByText(groupName)).not.toBeVisible()
  })

  test('adds upcoming and overdue tasks and flips the workspace status banner', async ({ page }) => {
    await page.goto('/')
    await createAndSelectGroup(page)

    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByLabel('Task name').fill('Future task')
    await page.getByLabel('Due date').fill('2099-12-31')
    await page.getByRole('button', { name: 'Create task' }).click()
    await expect(page.getByLabel('Task name: Future task')).toBeVisible()
    await expect(page.locator('main header').getByRole('status')).toHaveText("You're on Track")

    await page.getByRole('button', { name: 'Add task' }).click()
    const overdueModal = page.getByRole('dialog', { name: 'Create a task' })
    await overdueModal.getByLabel('Task name').fill('Past due task')
    await overdueModal.getByLabel('Due date').fill('2000-01-01')
    await overdueModal.getByRole('button', { name: 'Create task' }).click()
    await expect(page.locator('main header').getByRole('status')).toHaveText('You Have Overdue Tasks')
    await page.locator('details summary', { hasText: 'Overdue' }).click()
    await expect(page.getByLabel('Task name: Past due task')).toBeVisible()
  })

  test('completes, uncompletes, and clears completed tasks', async ({ page }) => {
    await page.goto('/')
    await createAndSelectGroup(page)

    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByLabel('Task name').fill('Disposable task')
    await page.getByLabel('Due date').fill('2099-12-31')
    await page.getByRole('button', { name: 'Create task' }).click()

    await page.getByLabel('Mark as complete').click()
    await page.locator('details summary', { hasText: 'Completed' }).click()
    await expect(page.getByLabel('Task name: Disposable task')).toBeVisible()

    // Uncomplete moves it back to Up next
    await page.getByLabel('Mark as incomplete').click()
    await expect(page.getByLabel('Task name: Disposable task')).toBeEnabled()

    // Complete again and clear
    await page.getByLabel('Mark as complete').click()
    await page.getByRole('button', { name: 'Clear' }).click()
    await expect(page.getByLabel('Task name: Disposable task')).not.toBeVisible()
  })

  test('edits task name and due date inline and persists across page reload', async ({ page }) => {
    await page.goto('/')
    const groupName = await createAndSelectGroup(page)

    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByLabel('Task name').fill('Initial task')
    await page.getByLabel('Due date').fill('2099-06-01')
    await page.getByRole('button', { name: 'Create task' }).click()
    await expect(page.getByLabel('Task name: Initial task')).toBeVisible()

    const namePatch = page.waitForResponse(
      (res) => res.url().includes('/updateToDoItem') && res.request().method() === 'PATCH',
    )
    await page.getByLabel('Task name: Initial task').fill('Edited task')
    expect((await namePatch).status()).toBe(200)
    await expect(page.getByLabel('Task name: Edited task')).toHaveValue('Edited task')

    const datePatch = page.waitForResponse(
      (res) => res.url().includes('/updateToDoItem') && res.request().method() === 'PATCH',
    )
    await page.getByLabel('Due date for Edited task').fill('2099-07-15')
    expect((await datePatch).status()).toBe(200)

    await page.reload()
    const nav = page.getByRole('navigation', { name: 'Your lists' })
    await expect(nav.getByText(groupName)).toBeVisible()
    await nav.getByText(groupName).click()

    await expect(page.getByLabel('Task name: Edited task')).toHaveValue('Edited task')
    await expect(page.getByLabel('Due date for Edited task')).toHaveValue('2099-07-15')
  })

  test('moves a task to Overdue when its due date is edited into the past', async ({ page }) => {
    await page.goto('/')
    await createAndSelectGroup(page)

    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByLabel('Task name').fill('Rescheduled task')
    await page.getByLabel('Due date').fill('2099-08-01')
    await page.getByRole('button', { name: 'Create task' }).click()
    await expect(page.locator('main header').getByRole('status')).toHaveText("You're on Track")

    const datePatch = page.waitForResponse(
      (res) => res.url().includes('/updateToDoItem') && res.request().method() === 'PATCH',
    )
    await page.getByLabel('Due date for Rescheduled task').fill('2000-01-01')
    expect((await datePatch).status()).toBe(200)

    await expect(page.locator('main header').getByRole('status')).toHaveText('You Have Overdue Tasks')
    await page.locator('details summary', { hasText: 'Overdue' }).click()
    await expect(page.getByLabel('Task name: Rescheduled task')).toBeVisible()
  })

  test('sends a prompt to the AI coach and reloads updated tasks', async ({ page }) => {
    test.skip(isLiveApi, 'Uses mocked AI coach response for deterministic test runs.')
    await page.goto('/')

    await page.getByRole('button', { name: 'Open AI coach' }).click()
    await page.getByLabel('Message your AI coach').fill('Break down my launch')
    await page.getByRole('button', { name: 'Send message' }).click()

    await expect(page.getByText('I added Coach-suggested step to your list.')).toBeVisible()
    await expect(page.getByLabel('Task name: Coach-suggested step')).toBeVisible()
  })

  test('auto-opens the AI coach once per day with the 5:00 PM check-in prompt', async ({ page }) => {
    test.skip(isLiveApi, 'Uses mocked 5:00 PM check-in response.')
    await page.route('http://localhost:8080/ai-chat/check-in**', async (route) => {
      await route.fulfill({
        json: {
          available: true,
          date: '2026-12-27',
          response:
            '5:00 PM check-in: Submit taxes is overdue. Why did it slip, and would you like help restructuring it?',
          overdueCount: 1,
          incompleteCount: 0,
        },
      })
    })

    await page.goto('/')
    await expect(page.getByRole('region', { name: 'AI coach' })).toBeVisible()
    await expect(page.getByText(/Submit taxes is overdue/)).toBeVisible()
  })

  test('shows an accessible alert when the API is unreachable', async ({ page }) => {
    test.skip(isLiveApi, 'Simulates API failure.')
    await page.route('http://localhost:8080/getToDoLists', (route) =>
      route.fulfill({ status: 500, body: 'Server error' }),
    )

    await page.goto('/')
    await expect(page.getByRole('alert')).toContainText('Could not connect to your workspace')
  })
})
