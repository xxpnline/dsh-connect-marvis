//#region src/cloud-images.ts
/** Host defaults, copied from `dsh-llm-pi-ai`'s `requestImagePolicy`. */
const DEFAULT_MAX_REQUEST_PIXELS = 4194304;
const DEFAULT_MAX_REQUEST_BYTES = 1048576;
/**
* Aspect-preserving integer dimensions inside a total-pixel budget.
*
* A byte-for-byte reimplementation of the host's `requestImageDimensions`: the store derives
* its cache key from the target, so a different rounding would silently miss every cached
* variant and re-encode the image on every turn.
*/
function requestImageDimensions(width, height, maxPixels) {
	const scale = Math.min(1, Math.sqrt(maxPixels / (width * height)));
	if (scale === 1) return {
		width,
		height
	};
	if (width >= height) {
		let projectedWidth = Math.max(1, Math.floor(width * scale));
		let projectedHeight = Math.max(1, Math.round(projectedWidth * height / width));
		while (projectedWidth * projectedHeight > maxPixels && projectedWidth > 1) {
			projectedWidth -= 1;
			projectedHeight = Math.max(1, Math.round(projectedWidth * height / width));
		}
		return {
			width: projectedWidth,
			height: projectedHeight
		};
	}
	let projectedHeight = Math.max(1, Math.floor(height * scale));
	let projectedWidth = Math.max(1, Math.round(projectedHeight * width / height));
	while (projectedWidth * projectedHeight > maxPixels && projectedHeight > 1) {
		projectedHeight -= 1;
		projectedWidth = Math.max(1, Math.round(projectedHeight * width / height));
	}
	return {
		width: projectedWidth,
		height: projectedHeight
	};
}
function positiveInteger(value) {
	const n = typeof value === "number" ? value : Number(value);
	return Number.isSafeInteger(n) && n > 0 ? n : null;
}
/**
* The store's `validateTarget` rejects anything but three positive safe integers, so a
* reference without measured dimensions cannot be projected — it falls back to a verbatim read.
*/
function imageTargetFor(ref, maxBytes = DEFAULT_MAX_REQUEST_BYTES, maxPixels = DEFAULT_MAX_REQUEST_PIXELS) {
	const width = positiveInteger(ref?.width);
	const height = positiveInteger(ref?.height);
	const cap = positiveInteger(maxBytes);
	if (width === null || height === null || cap === null) return null;
	const projected = requestImageDimensions(width, height, maxPixels);
	return {
		width: projected.width,
		height: projected.height,
		maxBytes: cap
	};
}
/** Normalise whatever the store returned into canonical base64 + a media type. */
function encodeImageBytes(data, mediaType) {
	const type = typeof mediaType === "string" && mediaType ? mediaType : "image/png";
	if (typeof data === "string") return data.length > 0 ? {
		data,
		mediaType: type
	} : null;
	if (data instanceof Uint8Array) return data.byteLength > 0 ? {
		data: Buffer.from(data).toString("base64"),
		mediaType: type
	} : null;
	if (data instanceof ArrayBuffer) {
		const bytes = new Uint8Array(data);
		return bytes.byteLength > 0 ? {
			data: Buffer.from(bytes).toString("base64"),
			mediaType: type
		} : null;
	}
	if (Array.isArray(data) && data.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
		const bytes = Uint8Array.from(data);
		return bytes.byteLength > 0 ? {
			data: Buffer.from(bytes).toString("base64"),
			mediaType: type
		} : null;
	}
	return null;
}
/**
* Read the host attachment service off the Cordis context.
*
* Resolved per request rather than at apply time: the store may be mounted after this plugin,
* and `get` throws for services the plugin does not inject.
*/
function attachmentStoreOf(ctx) {
	if (!ctx || typeof ctx.get !== "function") return null;
	try {
		const store = ctx.get("attachments");
		return store && typeof store === "object" ? store : null;
	} catch {
		return null;
	}
}
/**
* Build the resolver the cloud adapter calls for each image block.
*
* Failures are swallowed here and reported through the adapter's `droppedImage` path: one
* unreadable screenshot must degrade the request visibly, not abort the turn.
*/
function createImageResolver(storeOf, options = {}) {
	return async (ref, signal) => {
		const store = storeOf();
		if (!store || typeof ref?.attachmentId !== "string" || !ref.attachmentId) return null;
		const target = imageTargetFor(ref, options.maxBytes, options.maxPixels);
		try {
			const read = target !== null && typeof store.readImageRequest === "function" ? await store.readImageRequest(ref, target, signal) : typeof store.readImage === "function" ? await store.readImage(ref, signal) : void 0;
			if (!read) return null;
			const mediaType = typeof read.mediaType === "string" && read.mediaType ? read.mediaType : ref.mediaType;
			return encodeImageBytes(read.data, mediaType);
		} catch {
			return null;
		}
	};
}
//#endregion
export { DEFAULT_MAX_REQUEST_BYTES, DEFAULT_MAX_REQUEST_PIXELS, attachmentStoreOf, createImageResolver, encodeImageBytes, imageTargetFor, requestImageDimensions };
