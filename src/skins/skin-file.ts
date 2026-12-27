/**
 * The chosen skin's file, kept on the device: it is there at once at the next
 * start, without the internet, and a file picked on a phone can be read again.
 */
import { getStored, putStored } from '../lib/big-storage'
import { savedSkin } from './skin-museum'

const KEY = 'skin-file'
interface Kept { url: string; bytes: ArrayBuffer }

export const keepSkinFile = (url: string, bytes: ArrayBuffer): Promise<unknown> => putStored(KEY, { url, bytes } satisfies Kept)

/** A skin is a zip archive; a phone lets people pick any file. */
export const isZip = (bytes: ArrayBuffer): boolean => {
  const [p, k] = new Uint8Array(bytes)
  return p === 0x50 && k === 0x4b
}

const blobUrl = (bytes: ArrayBuffer) => URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
export { blobUrl as skinBlobUrl }

/** An address of the last chosen skin's file, or null when it is not kept. */
export async function keptSkinUrl(): Promise<string | null> {
  const saved = savedSkin()
  if (!saved) return null
  try {
    const kept = (await getStored(KEY)) as Kept | undefined
    return kept?.url === saved.url ? blobUrl(kept.bytes) : null
  } catch {
    return null
  }
}
