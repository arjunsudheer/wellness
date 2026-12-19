import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('http://localhost:8080/**', async (route) => {
    const url = new URL(route.request().url())

    if (url.pathname === '/getToDoLists') {
      await route.fulfill({ json: { 0: 'My Tasks' } })
      return
    }

    if (url.pathname === '/getToDoItems') {
      await route.fulfill({ json: [] })
      return
    }

    await route.fulfill({ status: 201, body: 'OK' })
  })
})

test('mobile layout keeps navigation, task creation, and content usable without overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  await expect(page.getByRole('heading', { name: 'My Tasks' })).toBeVisible()
  const title = page.getByRole('heading', { name: 'My Tasks' })
  const addTask = page.getByRole('button', { name: 'Add task' })
  const titleBox = await title.boundingBox()
  const addTaskBox = await addTask.boundingBox()
  expect(titleBox).not.toBeNull()
  expect(addTaskBox).not.toBeNull()
  expect(addTaskBox!.y).toBeLessThan(titleBox!.y + titleBox!.height)

  await expect(page.getByRole('status')).toHaveText("You're on Track")
  const statusBox = await page.locator('main header').getByRole('status').boundingBox()
  expect(statusBox).not.toBeNull()
  expect(statusBox!.y).toBeGreaterThan(titleBox!.y + titleBox!.height)

  await page.getByRole('button', { name: 'Open navigation menu' }).click()
  await expect(page.getByRole('navigation', { name: 'Your lists' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible()
  await page.getByRole('button', { name: 'Close navigation menu' }).click()

  await page.getByRole('button', { name: 'Add task' }).click()
  await expect(page.getByRole('dialog', { name: 'Create a task' })).toBeVisible()

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }))
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport)
})

test('desktop layout shows the task navigation and creation action', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')

  await expect(page.getByRole('navigation', { name: 'Your lists' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add task' })).toBeVisible()

  const header = page.locator('main header')
  const titleRow = await header.locator(':scope > div').first().boundingBox()
  await expect(header.getByRole('status')).toHaveText("You're on Track")
  const statusRow = await header.getByRole('status').boundingBox()
  const addTask = await header.getByRole('button', { name: 'Add task' }).boundingBox()
  const headerBox = await header.boundingBox()
  expect(titleRow).not.toBeNull()
  expect(statusRow).not.toBeNull()
  expect(addTask).not.toBeNull()
  expect(headerBox).not.toBeNull()
  expect(statusRow!.x).toBeGreaterThan(titleRow!.x)
  expect(statusRow!.x).toBeLessThan(addTask!.x)
  expect(addTask!.x + addTask!.width).toBeCloseTo(headerBox!.x + headerBox!.width, 0)
})

test('shows the overdue warning when the list has overdue tasks', async ({ page }) => {
  await page.route('http://localhost:8080/getToDoItems**', async (route) => {
    await route.fulfill({
      json: [{ id: 1, name: 'Past due task', date: '2000-01-01', completed: false, belongsTo: '0' }],
    })
  })

  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('You Have Overdue Tasks')
})

test('task groups stack in order and can be collapsed, with sign-in in the sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')

  const groups = page.locator('details')
  await expect(groups).toHaveCount(3)
  await expect(groups.nth(0).locator('summary h2')).toHaveText('Up next')
  await expect(groups.nth(1).locator('summary h2')).toHaveText('Overdue')
  await expect(groups.nth(2).locator('summary h2')).toHaveText('Completed')
  await expect(groups.nth(0)).toHaveJSProperty('open', true)
  await expect(groups.nth(1)).toHaveJSProperty('open', false)

  await groups.nth(0).locator('summary').click()
  await expect(groups.nth(0)).toHaveJSProperty('open', false)
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('main').getByRole('link', { name: 'Sign in' })).toHaveCount(0)
})

test('theme choice persists and the AI coach uses the motivAItor heading', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')

  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => page.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor)).toBe('rgb(11, 18, 32)')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  const chatButton = page.getByRole('button', { name: 'Open AI coach' })
  await expect(chatButton).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await page.getByRole('button', { name: 'Open AI coach' }).click()
  const coachPanel = page.getByRole('region', { name: 'AI coach' })
  const panelBox = await coachPanel.boundingBox()
  const viewport = page.viewportSize()
  expect(panelBox).not.toBeNull()
  expect(viewport).not.toBeNull()
  expect(panelBox!.x + panelBox!.width).toBeCloseTo(viewport!.width, 0)
  expect(panelBox!.y).toBe(0)
  expect(panelBox!.height).toBe(viewport!.height)
  await expect(page.getByRole('button', { name: 'Open AI coach' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'motivAItor' })).toBeVisible()
  await expect(page.getByText('A thoughtful nudge, whenever you need one')).toHaveCount(0)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Light', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect.poll(() => page.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
})

test('login and registration forms fit a mobile viewport and link between routes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/login')

  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.getByLabel('Email')).toBeVisible()
  await page.getByRole('link', { name: 'Create an account' }).click()
  await expect(page).toHaveURL('/register')
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()
  await expect(page.getByLabel('Name')).toBeVisible()

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }))
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport)
})

test('unknown routes show a mobile-friendly 404 with a route home', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/this-page-does-not-exist')

  await expect(page.getByRole('heading', { name: 'This path wandered off.' })).toBeVisible()
  await page.getByRole('link', { name: 'Back to my day' }).click()
  await expect(page).toHaveURL('/')

  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }))
  expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport)
})
