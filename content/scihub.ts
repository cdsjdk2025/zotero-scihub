import { Batch, BatchPanel, Captcha } from './batch'
import type { ZoteroItem, IZotero, ZoteroObserver } from '../typings/zotero'
import { ItemPane } from './itemPane'
import { ToolsPane } from './toolsPane'
import { UrlUtil } from './urlUtil'
import { ZoteroUtil } from './zoteroUtil'

declare const Zotero: IZotero

enum HttpCodes {
  // Zotero.HTTP.request reports 0 when no response came back (DNS failure, connection refused...)
  NO_RESPONSE = 0,
  DONE = 200,
  NOT_FOUND = 404,
  RATE_LIMIT = 429,
  SERVER_ERROR = 500,
}

class PdfNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PdfNotFoundError'
    Object.setPrototypeOf(this, PdfNotFoundError.prototype)
  }
}

class NetworkError extends Error {
  constructor(host: string, reason = 'Network error') {
    super(`${reason} at ${host}`)
    this.name = 'NetworkError'
    Object.setPrototypeOf(this, NetworkError.prototype)
  }
}

class ItemObserver implements ZoteroObserver {
  // Called when a new item is added to the library
  public async notify(event: string, _type: string, ids: [number], _extraData: Record<string, any>) {
    const automaticPdfDownload = Zotero.Scihub.isAutomaticPdfDownload()

    if (event === 'add' && automaticPdfDownload) {
      const items = await Zotero.Items.getAsync(ids)
      void Zotero.Scihub?.updateItems(items).catch((error: unknown) => Zotero.logError(String(error)))
    }
  }
}

class Scihub {
  private static readonly DEFAULT_SCIHUB_URL = 'https://sci-hub.ru/'
  // Sci-Hub stopped adding papers in 2022; newer ones are often uploaded to Sci-Net
  private static readonly DEFAULT_SCINET_URL = 'https://sci-net.xyz/'
  private static readonly DEFAULT_AUTOMATIC_PDF_DOWNLOAD = true
  private static readonly MENU_ELEMENT_CLASS = 'zotero-scihub-menu'
  private static readonly USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 11_3_1 like Mac OS X) AppleWebKit/603.1.30 (KHTML, like Gecko) Version/10.0 Mobile/14E304 Safari/602.1'
  private observerId: string | null = null
  private prefPaneId: string | null = null
  private initialized = false
  private pluginId = ''
  private rootURI = ''
  public ItemPane: ItemPane
  public ToolsPane: ToolsPane

  constructor() {
    this.ItemPane = new ItemPane()
    this.ToolsPane = new ToolsPane()
  }

  public init({ id, rootURI }: { id: string, version: string, rootURI: string }): void {
    this.pluginId = id
    this.rootURI = rootURI
  }

  public getBaseScihubUrl(): string {
    if (Zotero.Prefs.get('zoteroscihub.scihub_url') === undefined) {
      Zotero.Prefs.set('zoteroscihub.scihub_url', Scihub.DEFAULT_SCIHUB_URL)
    }

    return (Zotero.Prefs.get('zoteroscihub.scihub_url') as string).trim()
  }

  public getBaseScinetUrl(): string {
    if (Zotero.Prefs.get('zoteroscihub.scinet_url') === undefined) {
      Zotero.Prefs.set('zoteroscihub.scinet_url', Scihub.DEFAULT_SCINET_URL)
    }

    return (Zotero.Prefs.get('zoteroscihub.scinet_url') as string).trim()
  }

  public isAutomaticPdfDownload(): boolean {
    if (Zotero.Prefs.get('zoteroscihub.automatic_pdf_download') === undefined) {
      Zotero.Prefs.set('zoteroscihub.automatic_pdf_download', Scihub.DEFAULT_AUTOMATIC_PDF_DOWNLOAD)
    }

    return Zotero.Prefs.get('zoteroscihub.automatic_pdf_download') as boolean
  }

  public async startup(): Promise<void> {
    if (this.initialized) return
    this.stopped = false
    // Register the callback in Zotero as an item observer
    this.observerId = Zotero.Notifier.registerObserver(new ItemObserver(), ['item'], 'Scihub')
    this.prefPaneId = await Zotero.PreferencePanes.register({
      pluginID: this.pluginId,
      src: `${this.rootURI}content/preferences.xhtml`,
      label: 'Zotero Scihub',
      image: `${this.rootURI}skin/default/sci-hub-logo.svg`,
    })
    for (const win of Zotero.getMainWindows()) {
      if (win.ZoteroPane) this.addToWindow(win)
    }
    this.initialized = true
  }

  public shutdown(): void {
    this.stopped = true
    this.cancel()
    this.panel.close()
    if (this.observerId) {
      Zotero.Notifier.unregisterObserver(this.observerId)
      this.observerId = null
    }
    if (this.prefPaneId) {
      Zotero.PreferencePanes.unregister(this.prefPaneId)
      this.prefPaneId = null
    }
    for (const win of Zotero.getMainWindows()) {
      this.removeFromWindow(win)
    }
    this.initialized = false
  }

  public addToWindow(win: Window & Record<string, any>): void {
    const doc = win.document as Document & { createXULElement: (tagName: string) => HTMLElement }
    if (doc.querySelector(`.${Scihub.MENU_ELEMENT_CLASS}`)) return
    win.MozXULElement.insertFTLIfNeeded('zotero-scihub.ftl')

    if (this.batch) this.display(this.batch)
    const icon = `${this.rootURI}skin/default/sci-hub-logo.svg`
    const addMenu = (popupId: string, menuId: string, l10nId: string, command: () => Promise<void>) => {
      const popup = doc.getElementById(popupId)
      if (!popup) return
      const separator = doc.createXULElement('menuseparator')
      separator.classList.add(Scihub.MENU_ELEMENT_CLASS)
      const menuitem = doc.createXULElement('menuitem')
      menuitem.id = menuId
      menuitem.classList.add('menuitem-iconic', Scihub.MENU_ELEMENT_CLASS)
      menuitem.setAttribute('data-l10n-id', l10nId)
      menuitem.setAttribute('image', icon)
      menuitem.addEventListener('command', () => {
        command().catch((err: unknown) => Zotero.logError(err instanceof Error ? err : String(err)))
      })
      popup.append(separator, menuitem)
    }

    addMenu('zotero-itemmenu', 'zotero-itemmenu-scihub', 'zotero-scihub-update-item', () => this.ItemPane.updateSelectedItems())
    addMenu('zotero-collectionmenu', 'zotero-collectionmenu-scihub', 'zotero-scihub-update-collection', () => this.ItemPane.updateSelectedEntity())
    addMenu('menu_ToolsPopup', 'zotero-scihub-tools-updateall', 'zotero-scihub-update-all', () => this.ToolsPane.updateAll())
  }

  public removeFromWindow(win: Window): void {
    for (const elem of Array.from(win.document.querySelectorAll(`.${Scihub.MENU_ELEMENT_CLASS}`))) {
      elem.remove()
    }
    win.document.querySelector('[href="zotero-scihub.ftl"]')?.remove()
  }

  private batch?: Batch
  private panel = new BatchPanel()
  private stopped = false
  private cooldown = 0
  private drain: Promise<void> = Promise.resolve()

  public updateItems(items: ZoteroItem[]): Promise<void> {
    if (this.stopped) return Promise.resolve()
    const batch = this.batch ?? new Batch()
    const previousSize = batch.items.size
    for (const item of items) {
      if (!item.isRegularItem()) continue
      const key = `${item.libraryID}/${item.id}`
      if (!batch.items.has(key)) batch.items.set(key, item)
    }
    if (batch.items.size === previousSize) return this.drain
    if (!this.batch) {
      this.batch = batch
      // Keep an in-flight import serialized even when a new run follows cancellation.
      this.drain = this.drain.then(() => this.run(batch))
    }
    this.display(batch)
    return this.drain
  }

  public cancel(): void {
    const batch = this.batch
    if (!batch) return
    batch.state = 'cancelled'
    this.batch = undefined
    batch.wake?.()
    this.display(batch)
  }

  public resume(): void {
    if (this.batch?.state === 'paused') {
      this.batch.state = 'running'
      this.batch.wake?.()
    }
  }

  private display(batch: Batch): void {
    if (this.stopped || (this.batch && batch !== this.batch)) return
    try {
      this.panel.render(batch, () => this.cancel(), () => this.resume())
    } catch (error) {
      Zotero.logError(String(error))
    }
  }

  private async run(batch: Batch): Promise<void> {
    for (const item of batch.items.values()) {
      if (batch !== this.batch) return
      let doi = ''
      batch.current = String(item.id)
      try {
        batch.current = item.getField('title') || batch.current
        doi = this.getDoi(item) || ''
        if (!doi || this.hasPdfAttachment(item)) {
          batch.skipped++
          continue
        }
        while (batch === this.batch) {
          this.display(batch)
          try {
            await this.updateItem(doi, item, batch)
            batch.success++
            break
          } catch (error) {
            batch.check()
            if (!(error instanceof Captcha)) throw error
            batch.state = 'paused'
            Zotero.openInViewer(error.url)
            await new Promise<void>(resolve => {
              batch.wake = resolve
              this.display(batch)
            })
            batch.wake = undefined
          }
        }
      } catch (error) {
        if (batch === this.batch) {
          batch.state = 'running'
          const reason = error instanceof Error ? error.message : String(error)
          batch.failures.push([batch.current, doi, reason].map(s => s.replace(/[\r\n\t]/g, ' ')).join('\t'))
        }
      }
    }
    if (batch === this.batch) {
      batch.state = 'completed'
      this.batch = undefined
    }
    this.display(batch)
  }

  private async updateItem(doi: string, item: ZoteroItem, batch: Batch) {
    let first: unknown
    for (const primary of [true, false]) {
      batch.check()
      try {
        const url = new URL(doi, primary ? this.getBaseScihubUrl() : this.getBaseScinetUrl())
        const pdf = primary
          ? await this.fetchScihubPdfUrl(url, batch)
          : await this.fetchScinetPdfUrl(url, batch)
        const target = UrlUtil.urlToHttps(pdf)
        const xhr = await this.request(target, batch, 'arraybuffer')
        if (xhr.status === HttpCodes.NOT_FOUND) throw new PdfNotFoundError('PDF HTTP 404')
        await ZoteroUtil.attachRemotePDFToItem(target, item, xhr.response as ArrayBuffer, batch)
        return
      } catch (error) {
        batch.check()
        if (!(error instanceof PdfNotFoundError || error instanceof NetworkError)) throw error
        if (!first || first instanceof PdfNotFoundError) first = error
      }
    }
    batch.check()
    await this.waitForServer(batch)
    batch.check()
    if (!await this.attachOpenAccessPdf(item)) {
      if (first instanceof NetworkError) throw first
      throw new PdfNotFoundError('PDF not found on Sci-Hub, Sci-Net or open access')
    }
  }

  private async attachOpenAccessPdf(item: ZoteroItem): Promise<boolean> {
    Zotero.debug(`scihub: looking for an open-access copy of "${item.getField('title')}"`)
    try {
      return !!(await Zotero.Attachments.addAvailableFile(item))
    } catch (error) {
      Zotero.debug(`scihub: open-access lookup failed: ${error}`)
      return false
    }
  }

  private async waitForServer(batch: Batch) {
    const maxWait = 2147483647
    while (this.cooldown > Date.now()) await batch.wait(Math.min(maxWait, this.cooldown - Date.now()))
  }

  private async request(url: URL, batch: Batch, responseType: 'document' | 'arraybuffer'): Promise<XMLHttpRequest> {
    const second = 1000
    const pageTimeout = 20000
    const pdfTimeout = 60000
    const timeout = responseType === 'document' ? pageTimeout : pdfTimeout
    const defaultCooldown = 30000
    const retries = 1
    for (let attempt = 0; ; attempt++) {
      batch.check()
      await this.waitForServer(batch)
      batch.check()
      let xhr: XMLHttpRequest
      try {
        xhr = await Zotero.HTTP.request('GET', url.href, {
          cancellerReceiver: abort => {
            batch.wake = abort
            if (batch.state === 'cancelled') abort()
          },
          responseType, noCache: true, successCodes: false, timeout, errorDelayMax: 0,
          headers: { 'User-Agent': Scihub.USER_AGENT },
        })
      } catch (error) {
        batch.wake = undefined
        batch.check()
        if (!/timeout|timed out|network|NS_ERROR|connection|offline/i.test(String(error))) throw error
        if (attempt >= retries) throw new NetworkError(url.host)
        await batch.wait(second)
        continue
      }
      batch.wake = undefined
      const status = xhr.status
      if (status === HttpCodes.RATE_LIMIT || status >= HttpCodes.SERVER_ERROR) {
        const retry = xhr.getResponseHeader?.('Retry-After')?.trim()
        if (retry || status === HttpCodes.RATE_LIMIT) {
          const until = retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * second : Date.parse(retry || '')
          this.cooldown = Number.isFinite(until) && until > Date.now() ? until : Date.now() + defaultCooldown
        }
      }
      batch.check()
      // Storage URLs can return an HTML challenge instead of PDF bytes.
      // Parse only explicitly HTML responses, never execute the returned page.
      let doc = responseType === 'document' ? xhr.responseXML : null
      if (responseType === 'arraybuffer' && xhr.getResponseHeader?.('Content-Type')?.includes('text/html')) {
        const win = Zotero.getMainWindow() as typeof globalThis | null
        if (win) {
          const html = new TextDecoder().decode(xhr.response as ArrayBuffer)
          doc = new win.DOMParser().parseFromString(html, 'text/html')
        }
      }
      if (this.isCaptchaPage(doc?.querySelector('body'))) {
        throw new Captcha(xhr.responseURL || url.href)
      }
      if (status === HttpCodes.NO_RESPONSE || status === HttpCodes.RATE_LIMIT || status >= HttpCodes.SERVER_ERROR) {
        if (attempt >= retries) {
          if (status === HttpCodes.RATE_LIMIT) throw new Error('HTTP 429 · rate limited')
          throw new NetworkError(url.host, status ? `HTTP ${status}` : 'Network error')
        }
        if (this.cooldown <= Date.now()) await batch.wait(second)
        continue
      }
      if (status !== HttpCodes.DONE && status !== HttpCodes.NOT_FOUND) throw new Error(`HTTP ${status} ${xhr.statusText}`)
      return xhr
    }
  }

  private async fetchScihubPdfUrl(scihubUrl: URL, batch: Batch): Promise<string> {
    const xhr = await this.request(scihubUrl, batch, 'document')
    // Mirrors such as sci-hub.box redirect to a regional domain: resolve links against the final URL
    const pdfUrl = this.extractScihubPdfUrl(xhr.responseXML, xhr.responseURL || scihubUrl.href)
    const body = xhr.responseXML?.querySelector('body')

    if (xhr.status === HttpCodes.DONE && pdfUrl) {
      return pdfUrl
    } else if (xhr.status === HttpCodes.NOT_FOUND || xhr.status === HttpCodes.DONE) {
      // Any other 200 page (empty page, "not in the database", "try Sci-Net"...) means no PDF here
      if (!this.isPdfNotAvailable(body)) {
        const excerpt = 200
        Zotero.debug(`scihub: unrecognised page at "${scihubUrl}": ${body?.innerText?.trim().slice(0, excerpt)}`)
      }
      Zotero.debug(`scihub: PDF is not available at the moment "${scihubUrl}"`)
      throw new PdfNotFoundError(`Pdf is not available: ${scihubUrl}`)
    } else {
      Zotero.debug(`scihub: failed to fetch PDF from "${scihubUrl}"`)
      throw new Error(`${xhr.status} ${xhr.statusText}`)
    }
  }

  private async fetchScinetPdfUrl(scinetUrl: URL, batch: Batch): Promise<string> {
    const xhr = await this.request(scinetUrl, batch, 'document')
    // Sci-Net shows the paper in an iframe; unknown DOIs are redirected to the home page
    const rawUrl = xhr.responseXML?.querySelector('iframe[src*=".pdf"]')?.getAttribute('src')
    if (xhr.status === HttpCodes.DONE && rawUrl) {
      return new URL(rawUrl, xhr.responseURL || scinetUrl.href).href
    }
    Zotero.debug(`scihub: PDF is not available on Sci-Net "${scinetUrl}"`)
    throw new PdfNotFoundError(`Pdf is not available: ${scinetUrl}`)
  }

  private extractScihubPdfUrl(doc: Document | null | undefined, baseUrl: string): string | null {
    if (!doc) return null
    // older .tf domains have an iframe#pdf, .st domains an embed#pdf, and the
    // .ru domain (2026) a citation_pdf_url meta, an <object> and a download link
    const rawUrl = doc.querySelector('#pdf')?.getAttribute('src')
      ?? doc.querySelector('meta[name="citation_pdf_url"]')?.getAttribute('content')
      ?? doc.querySelector('object[type="application/pdf"]')?.getAttribute('data')
      ?? doc.querySelector('.download a')?.getAttribute('href')
    if (!rawUrl) return null
    // Resolve relative and protocol-relative ("//host/file.pdf") urls against the page
    return new URL(rawUrl, baseUrl).href
  }

  private isCaptchaPage(body: HTMLBodyElement | null | undefined): boolean {
    // sci-hub.ru serves an ALTCHA "are you a robot?" page (a "question" with a
    // single "answer" button) before giving the PDF. The article page also embeds
    // an altcha-widget (in its "report a problem" form), so the widget alone is not a sign
    return !!body?.querySelector('.question .answer, form[action*="captcha" i] input[name*="captcha" i]')
  }

  private isPdfNotAvailable(body: HTMLBodyElement | null | undefined): boolean {
    const innerHTML = body?.innerHTML
    // older .tf domain return rich error message
    // newer .st domains return empty page if pdf is not available
    // sci-hub.ru (2026) answers a 200 page "статья отсутствует в базе" (article not in
    // the database) for papers published after 2021, pointing to Sci-Net
    if (!innerHTML || innerHTML?.trim() === '' ||
      innerHTML?.match(/Please try to search again using DOI/im) ||
      innerHTML?.match(/статья не найдена в базе/im) ||
      innerHTML?.match(/(отсутствует|нет) в (моей )?базе/im)) {
      return true
    }
    return false
  }

  private hasPdfAttachment(item: ZoteroItem): boolean {
    return Zotero.Items.get(item.getAttachments()).some(attachment => attachment.isPDFAttachment())
  }

  private getDoi(item: ZoteroItem): string | null {
    const doiField = item.getField('DOI')
    const doi = doiField || this.getDoiFromExtra(item) || this.getDoiFromUrl(item)

    if (doi && (typeof doi === 'string') && doi.length > 0) {
      return doi
    }
    return null
  }

  private getDoiFromExtra(item: ZoteroItem): string | null {
    // For books "extra" field might contain DOI instead
    // values in extra are <key>: <value> separated by newline
    const extra = item.getField('extra')
    const match = extra?.match(/^DOI: (.+)$/m)
    if (match) {
      return match[1]
    }
    return null
  }

  private getDoiFromUrl(item: ZoteroItem): string | null {
    // If item was added by the doi.org url it can be extracted from its pathname
    const url = item.getField('url')
    const isDoiOrg = url?.match(/\bdoi\.org\b/i)
    if (isDoiOrg) {
      const doiPath = new URL(url).pathname
      return decodeURIComponent(doiPath).replace(/^\//, '')
    }
    return null
  }
}

Zotero.Scihub = new Scihub()

export { Scihub }
