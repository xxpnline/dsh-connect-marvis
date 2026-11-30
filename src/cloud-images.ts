/**
 * dsh-connect-marvis — Marvis as a DeepSeek Harness LLM provider.
 *
 * Copyright (c) 2026 NORMAN <https://github.com/xxpnline>. MIT licensed, see LICENSE.
 */
/**
 * Durable image attachments → base64 for the cloud request body.
 *
 * DSH never hands an adapter inline pixels: an image block is
 * `{ type: 'image', attachment: { attachmentId, mediaType, width, height, bytes } }` and the
 * bytes live in the host's attachment store. `dsh-llm-pi-ai` reads them through
 * `ctx.get('attachments').readImageRequest(ref, target, signal)`; this module does the same
 * thing without importing a host package (Gate 0), so the plugin stays structurally typed.
 *
 * Why a projection instead of the raw file: the store caps a request image at
 * `maxPixels`/`maxBytes`, and the vision models behind the cloud endpoint have a 44k-token
 * window on the smallest slot. A 200 KB PNG is ~70k tokens once base64-encoded, so sending the
 * original would fail at the endpoint instead of here.
 */

/** What a DSH image block carries; every field but the id is advisory. */
export interface ImageAttachmentLike {
  attachmentId?: string
  mediaType?: string
  bytes?: number
  width?: number
  height?: number
  [field: string]: unknown
}

/** The subset of the host attachment store this plugin uses. */
export interface AttachmentServiceLike {
  readImageRequest?: (
    ref: unknown,
    target: { width: number; height: number; maxBytes: number },
    signal?: AbortSignal,
  ) => Promise<{ data?: unknown; mediaType?: string } | undefined>
  readImage?: (ref: unknown, signal?: AbortSignal) => Promise<{ data?: unknown; mediaType?: string } | undefined>
}

/** Host defaults, copied from `dsh-llm-pi-ai`'s `requestImagePolicy`. */
export const DEFAULT_MAX_REQUEST_PIXELS = 4_194_304
export const DEFAULT_MAX_REQUEST_BYTES = 1_048_576

/**
 * Aspect-preserving integer dimensions inside a total-pixel budget.
 *
 * A byte-for-byte reimplementation of the host's `requestImageDimensions`: the store derives
 * its cache key from the target, so a different rounding would silently miss every cached
 * variant and re-encode the image on every turn.
 */
export function requestImageDimensions(width: number, height: number, maxPixels: number): { width: number; height: number } {
  const scale = Math.min(1, Math.sqrt(maxPixels / (width * height)))
  if (scale === 1) return { width, height }
  if (width >= height) {
    let projectedWidth = Math.max(1, Math.floor(width * scale))
    let projectedHeight = Math.max(1, Math.round((projectedWidth * height) / width))
    while (projectedWidth * projectedHeight > maxPixels && projectedWidth > 1) {
      projectedWidth -= 1
      projectedHeight = Math.max(1, Math.round((projectedWidth * height) / width))
    }
    return { width: projectedWidth, height: projectedHeight }
  }
  let projectedHeight = Math.max(1, Math.floor(height * scale))
  let projectedWidth = Math.max(1, Math.round((projectedHeight * width) / height))
  while (projectedWidth * projectedHeight > maxPixels && projectedHeight > 1) {
    projectedHeight -= 1
    projectedWidth = Math.max(1, Math.round((projectedHeight * width) / height))
  }
  return { width: projectedWidth, height: projectedHeight }
}

function positiveInteger(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/**
 * The store's `validateTarget` rejects anything but three positive safe integers, so a
 * reference without measured dimensions cannot be projected — it falls back to a verbatim read.
 */
export function imageTargetFor(
  ref: ImageAttachmentLike | null | undefined,
  maxBytes: number = DEFAULT_MAX_REQUEST_BYTES,
  maxPixels: number = DEFAULT_MAX_REQUEST_PIXELS,
): { width: number; height: number; maxBytes: number } | null {
  const width = positiveInteger(ref?.width)
  const height = positiveInteger(ref?.height)
  const cap = positiveInteger(maxBytes)
  if (width === null || height === null || cap === null) return null
  const projected = requestImageDimensions(width, height, maxPixels)
  return { width: projected.width, height: projected.height, maxBytes: cap }
}

/** Normalise whatever the store returned into canonical base64 + a media type. */
export function encodeImageBytes(data: unknown, mediaType: unknown): { data: string; mediaType: string } | null {
  const type = typeof mediaType === 'string' && mediaType ? mediaType : 'image/png'
  if (typeof data === 'string') {
    // Some stores hand back base64 already; an empty payload is a failed read, not an image.
    return data.length > 0 ? { data, mediaType: type } : null
  }
  if (data instanceof Uint8Array) return data.byteLength > 0 ? { data: Buffer.from(data).toString('base64'), mediaType: type } : null
  if (data instanceof ArrayBuffer) {
    const bytes = new Uint8Array(data)
    return bytes.byteLength > 0 ? { data: Buffer.from(bytes).toString('base64'), mediaType: type } : null
  }
  if (Array.isArray(data) && data.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    const bytes = Uint8Array.from(data as number[])
    return bytes.byteLength > 0 ? { data: Buffer.from(bytes).toString('base64'), mediaType: type } : null
  }
  return null
}

/**
 * Read the host attachment service off the Cordis context.
 *
 * Resolved per request rather than at apply time: the store may be mounted after this plugin,
 * and `get` throws for services the plugin does not inject.
 */
export function attachmentStoreOf(ctx: { get?: (name: string) => unknown } | null | undefined): AttachmentServiceLike | null {
  if (!ctx || typeof ctx.get !== 'function') return null
  try {
    const store = ctx.get('attachments')
    return store && typeof store === 'object' ? (store as AttachmentServiceLike) : null
  } catch {
    return null
  }
}

/**
 * Build the resolver the cloud adapter calls for each image block.
 *
 * Failures are swallowed here and reported through the adapter's `droppedImage` path: one
 * unreadable screenshot must degrade the request visibly, not abort the turn.
 */
export function createImageResolver(
  storeOf: () => AttachmentServiceLike | null,
  options: { maxBytes?: number; maxPixels?: number } = {},
): (ref: { attachmentId?: string; mediaType?: string; [field: string]: unknown }, signal?: AbortSignal) => Promise<{ data: string; mediaType: string } | null> {
  return async (ref, signal) => {
    const store = storeOf()
    if (!store || typeof ref?.attachmentId !== 'string' || !ref.attachmentId) return null
    const target = imageTargetFor(ref, options.maxBytes, options.maxPixels)
    try {
      const read =
        target !== null && typeof store.readImageRequest === 'function'
          ? await store.readImageRequest(ref, target, signal)
          : typeof store.readImage === 'function'
            ? await store.readImage(ref, signal)
            : undefined
      if (!read) return null
      const mediaType = typeof read.mediaType === 'string' && read.mediaType ? read.mediaType : ref.mediaType
      return encodeImageBytes(read.data, mediaType)
    } catch {
      return null
    }
  }
}
