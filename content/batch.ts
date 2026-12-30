import type { IZotero, ZoteroItem } from '../typings/zotero'

declare const Zotero: IZotero

export class Captcha extends Error {
  constructor(public url: string) {
    super('CAPTCHA')
  }
}

export class Batch {
  items = new Map<string, ZoteroItem>()
  state: 'running' | 'paused' | 'completed' | 'cancelled' = 'running'
  current = ''
  success = 0
  skipped = 0
  failures: string[] = []
  wake?: () => void
  get processed(): number { return this.success + this.skipped + this.failures.length }

  check(): void {
    if (this.state === 'cancelled') throw new Error('Cancelled')
  }

  async wait(ms: number): Promise<void> {
    this.check()
    await new Promise<void>(resolve => {
      const clock = Zotero.getMainWindow() ?? globalThis
      const timer = clock.setTimeout(resolve, ms)
      this.wake = () => {
        clock.clearTimeout(timer)
        resolve()
      }
    })
    this.wake = undefined
    this.check()
  }
}

// HTML controls in the main Zotero window keep the viewer non-modal and the
// buttons accessible while the native browser handles the challenge.
export class BatchPanel {
  private panel?: HTMLElement

  close(): void {
    this.panel?.remove()
    this.panel = undefined
  }

  render(batch: Batch, cancel: () => void, resume: () => void): void {
    const doc = Zotero.getMainWindow()?.document
    if (!doc) return
    const html = 'http://www.w3.org/1999/xhtml'
    if (this.panel?.ownerDocument !== doc) {
      this.close()
      this.panel = doc.createElementNS(html, 'section')
      this.panel.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:9999;background:Canvas;color:CanvasText;border:1px solid GrayText;border-radius:8px;padding:14px;' +
        'width:min(420px,85vw);box-shadow:0 4px 16px #0003;line-height:1.6;overflow-wrap:anywhere'
      doc.documentElement.append(this.panel)
    }
    const panel = this.panel
    panel.replaceChildren()
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, label = '') => {
      const element = doc.createElementNS(html, tag) as HTMLElementTagNameMap[K]
      element.textContent = label
      panel.append(element)
      return element
    }
    const button = (label: string, action: () => void) => {
      const control = add('button', label)
      control.onclick = action
    }
    const total = batch.items.size
    const done = batch.processed
    const full = 100
    const states = { running: '运行中', paused: '已暂停', completed: '已完成', cancelled: '已取消' }
    add('strong', `Sci-Hub · ${states[batch.state]} · ${Math.floor(done * full / total)}%`)
    const bar = add('progress')
    bar.style.width = '100%'
    bar.max = total
    bar.value = done
    add('div', `总计 ${total} · 已处理 ${done} · 剩余 ${total - done}`)
    add('div', `成功 ${batch.success} · 跳过 ${batch.skipped} · 失败 ${batch.failures.length}`)
    if (batch.state === 'running' || batch.state === 'paused') {
      add('div', batch.current).style.cssText = 'max-height:5em;overflow:auto'
      if (batch.state === 'paused') {
        add('div', '请在 Zotero 浏览器中完成人工验证，然后恢复。')
        button('恢复', resume)
      }
      button('取消', cancel)
    } else {
      if (batch.failures.length) {
        const list = add('textarea')
        list.style.width = '100%'
        list.readOnly = true
        list.value = ['标题\tDOI\t失败原因', ...batch.failures].join('\n')
        button('复制失败清单', () => {
          list.select()
          Zotero.Utilities.Internal.copyTextToClipboard(list.value)
        })
      }
      button('关闭', () => this.close())
    }
  }
}
