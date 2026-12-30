/* eslint-disable @typescript-eslint/no-magic-numbers */
import { expect } from 'chai'
import { createSandbox } from 'sinon'
import { JSDOM } from 'jsdom'
import { Zotero } from './zotero.mock'
import { regularItem1 as a, regularItem2 as b, itemWithPdf, itemWithoutDOI, captchaItem } from './zoteroItem.mock'
globalThis.Zotero = Zotero
import { Scihub } from '../content/scihub'

const sandbox = createSandbox()
const flush = () => new Promise(resolve => setImmediate(resolve))
const page = (html: string) => ({ status: 200, responseXML: new JSDOM(html).window.document })
const paper = page('<iframe id="pdf" src="/a.pdf"></iframe>')
const captcha = page('<div class="question"><button class="answer">Verify</button></div>')
const pdf = { status: 200, response: new TextEncoder().encode('%PDF-1.7').buffer }

describe('Global queue', () => {
  let hub: Scihub
  let doc: Document
  let request
  let viewer
  let imported
  beforeEach(() => {
    hub = new Scihub()
    Zotero.Scihub = hub
    const win = new JSDOM().window
    doc = win.document
    sandbox.stub(Zotero, 'getMainWindow').returns(win)
    request = sandbox.stub(Zotero.HTTP, 'request').callsFake((_method, _url, opts) =>
      Promise.resolve(opts.responseType === 'document' ? paper : pdf))
    viewer = sandbox.spy(Zotero, 'openInViewer')
    imported = sandbox.spy(Zotero.Attachments, 'createURLAttachmentFromTemporaryStorageDirectory')
  })
  afterEach(() => {
    hub.shutdown()
    sandbox.restore()
    Zotero.Scihub = new Scihub()
  })

  it('serializes overlapping manual and observer submissions and counts unique regular items', async () => {
    const register = sandbox.spy(Zotero.Notifier, 'registerObserver')
    await hub.startup()
    let release
    request.onFirstCall().returns(new Promise(resolve => { release = resolve }))
    const run = hub.updateItems([a, a, itemWithPdf, itemWithoutDOI])
    await register.firstCall.args[0].notify('add', 'item', [1], {})
    expect(request.callCount).to.equal(1)
    expect(doc.querySelector('progress')?.max).to.equal(4)
    release(paper)
    await run
    expect(imported.callCount).to.equal(2)
    expect(doc.querySelector('progress')?.value).to.equal(4)
    expect(doc.documentElement.textContent).to.include('成功 2 · 跳过 2 · 失败 0')
    expect(doc.documentElement.textContent).to.include('已完成 · 100%')
  })

  it('pauses only at a challenge and retries that DOI when Resume is clicked', async () => {
    request.onCall(2).resolves(captcha)
    const run = hub.updateItems([a, captchaItem, b])
    await flush()
    expect(doc.querySelector('progress')?.value).to.equal(1)
    expect(doc.documentElement.textContent).to.include('已暂停')
    expect(viewer.callCount).to.equal(1)
    expect(request.callCount).to.equal(3)
    doc.querySelector('button')?.click()
    await run
    expect(request.getCall(3).args[1]).to.equal(request.getCall(2).args[1])
    expect(imported.getCalls().map(call => String(call.args[0].parentItemID))).to.deep.equal(['1', '7', '2'])
  })

  it('reports a bad PDF and an import error, copies the details and continues', async () => {
    const copy = sandbox.spy(Zotero.Utilities.Internal, 'copyTextToClipboard')
    request.onCall(1).resolves({ status: 200, response: new ArrayBuffer(0) })
    sandbox.stub(Zotero.File, 'putContentsAsync').onFirstCall().rejects(new Error('disk full'))
    await hub.updateItems([a, b, captchaItem])
    expect(viewer.callCount).to.equal(0)
    expect(imported.callCount).to.equal(1)
    doc.querySelector('button')?.click()
    expect(copy.firstCall.args[0]).to.include('regularItemTitle1\t10.1037/a0023781\tInvalid PDF')
    expect(copy.firstCall.args[0]).to.include('regularItemTitle2\t10.1119/1.2805241\tdisk full')
  })

  it('aborts a live request, preserving completed work and stopping further dispatch', async () => {
    const abort = sandbox.spy()
    request.onCall(2).callsFake((_method, _url, opts) => new Promise((_resolve, reject) => {
      opts.cancellerReceiver(() => {
        abort()
        reject(new Error('cancelled'))
      })
    }))
    const run = hub.updateItems([a, b, captchaItem])
    await flush()
    doc.querySelector('button')?.click()
    await run
    expect(abort.callCount).to.equal(1)
    expect(imported.callCount).to.equal(1)
    expect(request.callCount).to.equal(3)
    expect(doc.documentElement.textContent).to.include('已取消')
  })

  it('cleans up paused work, controls and registrations on shutdown', async () => {
    const unregister = sandbox.spy(Zotero.Notifier, 'unregisterObserver')
    const pane = sandbox.spy(Zotero.PreferencePanes, 'unregister')
    await hub.startup()
    request.onFirstCall().resolves(captcha)
    const run = hub.updateItems([a, b])
    await flush()
    hub.shutdown()
    await run
    expect(unregister.callCount).to.equal(1)
    expect(pane.callCount).to.equal(1)
    expect(doc.querySelector('section')).to.equal(null)
    expect(request.callCount).to.equal(1)
  })

  it('retries a native timeout once and respects Retry-After across the queue', async () => {
    const clock = sandbox.useFakeTimers({ toFake: ['Date'] })
    const win = Zotero.getMainWindow()
    sandbox.stub(win, 'setTimeout').callsFake((cb, ms) => Number(clock.setTimeout(cb, ms)))
    request.onFirstCall().rejects(new Error('Request timed out after 20000 ms'))
    request.onCall(1).resolves(paper)
    request.onCall(2).resolves({ status: 429, getResponseHeader: () => '5' })
    const run = hub.updateItems([a, b])
    await clock.tickAsync(5999)
    expect(request.callCount).to.equal(3)
    await clock.tickAsync(1)
    await run
    expect(imported.callCount).to.equal(2)
    expect(viewer.callCount).to.equal(0)
  })

  it('bounds PDF storage 504 retries and falls back without a CAPTCHA', async () => {
    sandbox.stub(Zotero.getMainWindow(), 'setTimeout').callsFake((cb: () => void) => setImmediate(cb))
    request.onCall(1).resolves({ status: 504 })
    request.onCall(2).resolves({ status: 504 })
    request.onCall(3).resolves({ status: 404 })
    await hub.updateItems([a, b])
    expect(request.callCount).to.equal(6)
    expect(request.getCall(1).args[2].errorDelayMax).to.equal(0)
    expect(doc.querySelector('textarea')?.value).to.include('HTTP 504')
    expect(viewer.callCount).to.equal(0)
    expect(imported.callCount).to.equal(1)
  })

  it('cancels a rate-limit wait without another request', async () => {
    request.onFirstCall().resolves({ status: 429, getResponseHeader: () => '60' })
    const run = hub.updateItems([a, b])
    await flush()
    hub.cancel()
    await run
    expect(request.callCount).to.equal(1)
    expect(viewer.callCount).to.equal(0)
  })

  it('keeps the original URL filename when renaming is disabled', async () => {
    sandbox.stub(Zotero.Attachments, 'isRenameAllowedForType').returns(false)
    await hub.updateItems([a])
    expect(imported.firstCall.args[0].filename).to.equal('a.pdf')
  })

  it('reports an unknown exception without retries or opening the viewer', async () => {
    request.onFirstCall().rejects(new Error('unexpected response'))
    await hub.updateItems([a, b])
    expect(request.callCount).to.equal(3)
    expect(viewer.callCount).to.equal(0)
    expect(doc.querySelector('textarea')?.value).to.include('unexpected response')
  })

  it('recognizes explicit challenges at the storage URL, ignoring ordinary HTML', async () => {
    const html = (markup: string) => ({
      status: 403,
      responseURL: 'https://example.org/a.pdf',
      getResponseHeader: () => 'text/html',
      response: new TextEncoder().encode(markup).buffer,
    })
    request.onCall(1).resolves(html('<p>Access denied</p>'))
    request.onCall(3).resolves(html('<form action="/captcha"><input name="captcha"></form>'))
    const run = hub.updateItems([a, b])
    await flush()
    expect(doc.querySelector('progress')?.value).to.equal(1)
    expect(viewer.firstCall.args[0]).to.equal('https://example.org/a.pdf')
    hub.resume()
    await run
    expect(doc.querySelector('textarea')?.value).to.include('HTTP 403')
    expect(imported.callCount).to.equal(1)
  })
})
