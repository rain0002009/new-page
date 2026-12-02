import { createServer, type Server } from 'node:https'
import { mkdtemp, cp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, expect, chromium, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { getTestCertificate } from './test-cert'

let server: Server
let origin: string
const clients: { context: BrowserContext; profile: string }[] = []

test.beforeAll(async () => {
  const cert = await getTestCertificate()
  server = createServer({ key: cert.private, cert: cert.cert }, (req, res) => {
    const path = new URL(req.url!, 'https://localhost').pathname
    if (path.startsWith('/web/')) {
      const title = path.endsWith('/guide') ? 'UnoCSS 指南' : path.endsWith('/notes') ? '深度阅读笔记' : 'React 文档'
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(`<title>${title}</title><h1>${title}</h1>`)
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
  origin = `https://localhost:${(server.address() as { port: number }).port}`
})

test.afterEach(async () => {
  for (const client of clients.splice(0)) {
    await client.context.close()
    await rm(client.profile, { recursive: true, force: true })
  }
})

test.afterAll(async () => {
  await new Promise<void>(done => server.close(() => done()))
})

async function openExtensionClient(options?: { disableReadingListApi?: boolean }) {
  const profile = await mkdtemp(join(tmpdir(), 'new-page-reading-list-e2e-'))
  const extension = join(profile, 'extension')
  await cp(resolve('dist/chrome'), extension, { recursive: true })

  const manifestPath = join(extension, 'manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  expect(manifest.permissions).toEqual(expect.arrayContaining(['readingList']))
  manifest.host_permissions = ['https://localhost/*', 'https://*.localhost/*', 'file:///*']
  await writeFile(manifestPath, JSON.stringify(manifest))

  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    ignoreHTTPSErrors: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    viewport: { width: 1440, height: 920 },
    args: ['--enable-unsafe-extension-debugging', '--ignore-certificate-errors'],
  })
  clients.push({ context, profile })

  if (options?.disableReadingListApi) {
    await context.addInitScript(() => {
      if (typeof chrome !== 'undefined' && 'readingList' in chrome) {
        try {
          Object.defineProperty(chrome, 'readingList', { value: undefined, configurable: true })
        } catch {}
      }
    })
  }

  const session = await context.browser()!.newBrowserCDPSession()
  const { id } = await session.send('Extensions.loadUnpacked', { path: extension })
  const startupPages = context.pages()
  const page = await context.newPage()
  await page.goto(`chrome-extension://${id}/chrome_url_overrides/newtab.html`)
  for (const startup of startupPages) await startup.close()
  await expect(page.getByRole('heading', { name: '我的空间', exact: true })).toBeVisible()
  return { context, page }
}

async function drag(page: Page, source: Locator, target: Locator) {
  const from = (await source.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 18 })
  await page.mouse.up()
}

async function addSavedLink(page: Page, title: string, url: string) {
  const tab = await page.context().newPage()
  await tab.goto(url)
  await page.bringToFront()
  await drag(page, page.getByRole('article', { name: `待选 ${title}`, exact: true }), page.getByRole('region', { name: '收藏块 日常收藏', exact: true }))
  await expect(page.getByRole('link', { name: title, exact: true })).toBeVisible()
  await tab.close()
}

test('已收藏待读与 Chrome 阅读清单双向联动，区分移除与标为已读', async () => {
  const { page } = await openExtensionClient()
  const url = `${origin}/web/guide`
  await addSavedLink(page, 'UnoCSS 指南', url)

  const card = page.getByRole('article', { name: '链接 UnoCSS 指南', exact: true })
  await card.hover()
  await card.getByRole('button', { name: '加入阅读清单', exact: true }).click()

  await expect.poll(() => page.evaluate(async u => (await chrome.readingList.query({ url: u }))[0]?.hasBeenRead ?? null, url)).toBe(false)

  // Toggling bookmark off on card calls removeEntry in Chrome
  await card.hover()
  await card.getByRole('button', { name: '移出阅读清单', exact: true }).click()
  await expect.poll(() => page.evaluate(async u => (await chrome.readingList.query({ url: u })).length, url)).toBe(0)

  // Re-adding and clicking ✓ in Reading List page marks hasBeenRead: true in Chrome
  await card.hover()
  await card.getByRole('button', { name: '加入阅读清单', exact: true }).click()
  await expect.poll(() => page.evaluate(async u => (await chrome.readingList.query({ url: u }))[0]?.hasBeenRead ?? null, url)).toBe(false)

  await page.getByRole('button', { name: /^阅读清单/ }).click()
  const list = page.getByRole('list', { name: '阅读清单', exact: true })
  await expect(list.getByRole('link', { name: 'UnoCSS 指南', exact: true })).toBeVisible()
  await list.getByRole('button', { name: '标为已读', exact: true }).click()

  await expect(list).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '暂无待读', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(async u => (await chrome.readingList.query({ url: u }))[0]?.hasBeenRead ?? null, url)).toBe(true)

  // External Chrome update back to unread lights up saved link again
  await page.evaluate(async u => {
    await chrome.readingList.updateEntry({ url: u, hasBeenRead: false })
  }, url)
  await expect(page.getByRole('list', { name: '阅读清单', exact: true }).getByRole('link', { name: 'UnoCSS 指南', exact: true })).toBeVisible()

  // External Chrome removeEntry clears saved link mark
  await page.evaluate(async u => {
    await chrome.readingList.removeEntry({ url: u })
  }, url)
  await expect(page.getByRole('heading', { name: '暂无待读', exact: true })).toBeVisible()
})

test('未收藏浏览器条目融于同一阅读清单展示、总计数、标为已读、收藏入库与待选继承标记', async () => {
  const { page, context } = await openExtensionClient()
  const nativeUrl1 = `${origin}/web/react`
  const nativeUrl2 = `${origin}/web/guide`
  const inboxUnreadUrl = `${origin}/web/notes`

  await page.evaluate(async ([u1, u2]) => {
    await chrome.readingList.addEntry({ url: u1, title: '原生条目一', hasBeenRead: false })
    await chrome.readingList.addEntry({ url: u2, title: '原生条目二', hasBeenRead: false })
  }, [nativeUrl1, nativeUrl2])

  const navBtn = page.getByRole('button', { name: /^阅读清单/ })
  await expect(navBtn).toContainText('2')
  await navBtn.click()

  await expect(page.getByRole('heading', { name: '浏览器阅读清单条目' })).toHaveCount(0)
  const list = page.getByRole('list', { name: '阅读清单', exact: true })
  await expect(list).toHaveCount(1)
  await expect(list.getByRole('link')).toHaveCount(2)

  // Mark one native entry as read
  await list.getByRole('listitem').filter({ has: page.getByRole('link', { name: '原生条目一', exact: true }) }).getByRole('button', { name: '标为已读', exact: true }).click()
  await expect(list.getByRole('link')).toHaveText(['原生条目二'])
  await expect(navBtn).toContainText('1')
  await expect.poll(() => page.evaluate(async u => (await chrome.readingList.query({ url: u }))[0]?.hasBeenRead ?? null, nativeUrl1)).toBe(true)

  // Save the remaining native entry into Collection via button modal
  await list.getByRole('button', { name: '收藏 原生条目二', exact: true }).click()
  await page.getByRole('dialog', { name: '收藏到收藏块', exact: true }).getByRole('button', { name: '确认收藏', exact: true }).click()

  await expect(list.getByRole('link', { name: '原生条目二', exact: true })).toBeVisible()
  await expect(list.getByRole('button', { name: '收藏 原生条目二', exact: true })).toHaveCount(0)
  await expect(navBtn).toContainText('1')

  // Collecting an Open Tab whose URL is already unread in Chrome Reading List inherits mark automatically
  await page.evaluate(async u => {
    await chrome.readingList.addEntry({ url: u, title: '深度阅读笔记', hasBeenRead: false })
  }, inboxUnreadUrl)
  const tab = await context.newPage()
  await tab.goto(inboxUnreadUrl)
  await page.bringToFront()
  await page.getByRole('button', { name: '我的空间', exact: true }).click()
  await drag(page, page.getByRole('article', { name: '待选 深度阅读笔记', exact: true }), page.getByRole('region', { name: '收藏块 日常收藏', exact: true }))
  const savedCard = page.getByRole('article', { name: '链接 深度阅读笔记', exact: true })
  await expect(savedCard.getByRole('button', { name: '移出阅读清单', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(navBtn).toContainText('2')
})

test('设置开关关闭停止联动并隐藏未收藏浏览器条目，不支持 readingList 时静默降级', async () => {
  const { page } = await openExtensionClient()
  const savedUrl = `${origin}/web/react`
  const nativeUrl = `${origin}/web/guide`
  await addSavedLink(page, 'React 文档', savedUrl)

  await page.evaluate(async u => {
    await chrome.readingList.addEntry({ url: u, title: '原生未收藏', hasBeenRead: false })
  }, nativeUrl)

  const navBtn = page.getByRole('button', { name: /^阅读清单/ })
  await expect(navBtn).toContainText('1')

  // Turn off linkage in Settings
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const toggle = page.getByRole('switch', { name: '与浏览器阅读清单联动', exact: true })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()

  // Native entry hidden and local saved reading item doesn't push to Chrome
  await expect(navBtn).toContainText('0')
  await page.getByRole('button', { name: '我的空间', exact: true }).click()
  const card = page.getByRole('article', { name: '链接 React 文档', exact: true })
  await card.hover()
  await card.getByRole('button', { name: '加入阅读清单', exact: true }).click()
  await expect(navBtn).toContainText('1')
  expect(await page.evaluate(async u => (await chrome.readingList.query({ url: u })).length, savedUrl)).toBe(0)

  // Re-enable linkage reconciles local item to Chrome and shows native entry in the unified list
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect.poll(() => page.evaluate(async u => (await chrome.readingList.query({ url: u }))[0]?.hasBeenRead ?? null, savedUrl)).toBe(false)
  await expect(navBtn).toContainText('2')

  // Dragging native entry onto left sidebar space saves it into space collection
  await navBtn.click()
  const list = page.getByRole('list', { name: '阅读清单', exact: true })
  await expect(list.getByRole('link')).toHaveCount(2)
  await drag(page, list.getByRole('listitem').filter({ has: page.getByRole('link', { name: '原生未收藏', exact: true }) }), page.getByRole('button', { name: '我的空间', exact: true }))
  await expect(list.getByRole('link', { name: '原生未收藏', exact: true })).toBeVisible()
  await expect(list.getByRole('button', { name: '收藏 原生未收藏', exact: true })).toHaveCount(0)

  // Degraded environment without chrome.readingList hides toggle and keeps local reading list functional
  const degraded = await openExtensionClient({ disableReadingListApi: true })
  await degraded.page.getByRole('button', { name: '设置', exact: true }).click()
  await expect(degraded.page.getByRole('switch', { name: '与浏览器阅读清单联动', exact: true })).toHaveCount(0)
  await degraded.page.getByRole('button', { name: '我的空间', exact: true }).click()
  await addSavedLink(degraded.page, 'React 文档', `${origin}/web/react`)
  const degradedCard = degraded.page.getByRole('article', { name: '链接 React 文档', exact: true })
  await degradedCard.hover()
  await degradedCard.getByRole('button', { name: '加入阅读清单', exact: true }).click()
  await degraded.page.getByRole('button', { name: /^阅读清单/ }).click()
  await expect(degraded.page.getByRole('list', { name: '阅读清单', exact: true }).getByRole('link', { name: 'React 文档', exact: true })).toBeVisible()
})
