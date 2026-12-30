import type { ZoteroItem, IZotero } from '../typings/zotero'
import type { Batch } from './batch'
import { UrlUtil } from './urlUtil'

declare const Zotero: IZotero

export abstract class ZoteroUtil {
  // Use the same storage and naming APIs as importFromURL, without its long
  // HTTP retry loop. Some mirrors prepend whitespace before the PDF header.
  public static async attachRemotePDFToItem(pdfUrl: URL, item: ZoteroItem, data: ArrayBuffer, batch: Batch): Promise<void> {
    const bytes = new Uint8Array(data)
    const headerLimit = 1024
    const header = String.fromCharCode(...bytes.subarray(0, headerLimit))
    const prefix = header.match(/^\s*(?=%PDF-)/)
    if (!prefix) throw new Error('Invalid PDF response')

    const title = item.getField('title')
    const contentType = 'application/pdf'
    const attachments = Zotero.Attachments
    let name = UrlUtil.extractFileNameFromUrl(pdfUrl) || 'file'
    if (attachments.isRenameAllowedForType(contentType, item.libraryID)) {
      name = attachments.getFileBaseNameFromItem(item, { attachmentTitle: title })
    } else {
      try {
        name = decodeURIComponent(name)
      } catch {
        Zotero.debug('Sci-Hub: malformed URL filename')
      }
    }
    const filename = Zotero.File.getValidFileName(/\.pdf$/i.test(name) ? name : `${name}.pdf`)
    batch.check()
    const directory = await attachments.createTemporaryStorageDirectory()
    try {
      batch.check()
      const file = directory.clone()
      file.append(filename)
      const BlobType = (Zotero.getMainWindow() as typeof globalThis | null)?.Blob ?? Blob
      await Zotero.File.putContentsAsync(file, new BlobType([bytes.subarray(prefix[0].length)]))
      batch.check()
      await attachments.createURLAttachmentFromTemporaryStorageDirectory({
        directory: directory.path, libraryID: item.libraryID, parentItemID: item.id,
        title, filename, url: pdfUrl.href, contentType,
      })
    } catch (error) {
      if (directory.exists()) directory.remove(true)
      throw error
    }
  }
}
