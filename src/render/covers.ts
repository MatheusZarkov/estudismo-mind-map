import { type App, normalizePath, requestUrl, TFile } from 'obsidian';

const IMAGES: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	bmp: 'image/bmp',
	svg: 'image/svg+xml',
};

/** A book cover in the layouts with names beside, a round portrait in the ones with circles. */
export type CoverShape = 'card' | 'disc';
/** Height of a cover for each unit of width. */
export const COVER_RATIO = 4 / 3;

const SIZES = [96, 192];
const MAX_READY = 600;
/** Milliseconds without being drawn until a copy may leave. */
const STALE = 3000;
const MAX_LOADING = 3;
const MAX_BYTES = 25_000_000;

/** A file of the vault, or an address on the web. */
export type Cover = TFile | string;

/** The cover of a note, from the first of these properties that has one. An image is its own cover. */
export function coverOf(app: App, file: TFile, keys: string[], allowsWeb: boolean): Cover | null {
	if (file.extension.toLowerCase() in IMAGES) return file;
	if (file.extension !== 'md') return null;
	const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
	if (!frontmatter) return null;
	const names = Object.keys(frontmatter);
	for (const key of keys) {
		const name = names.find((candidate) => candidate.toLowerCase() === key);
		const address = name === undefined ? null : addressOf(frontmatter[name]);
		if (!address) continue;
		if (/^https?:\/\//i.test(address)) {
			if (allowsWeb) return address;
			continue;
		}
		const found =
			app.metadataCache.getFirstLinkpathDest(address, file.path) ?? app.vault.getFileByPath(normalizePath(address));
		if (found && found.extension.toLowerCase() in IMAGES) return found;
	}
	return null;
}

/** Reads links, embeds, Markdown images and plain paths. */
export function addressOf(value: unknown): string | null {
	// Without quotes, a link in the properties arrives as a list inside a list.
	let item = value;
	while (Array.isArray(item)) item = item[0] as unknown;
	if (typeof item !== 'string') return null;
	const text = item.trim();
	const wiki = /^!?\[\[([^\]|#]+)/.exec(text);
	if (wiki?.[1]) return wiki[1].trim();
	const markdown = /^!?\[[^\]]*\]\(<?([^)>]+?)>?(?:\s+"[^"]*")?\)/.exec(text);
	if (!markdown?.[1]) return text || null;
	try {
		return /^https?:/i.test(markdown[1]) ? markdown[1] : decodeURIComponent(markdown[1]);
	} catch {
		return markdown[1];
	}
}

interface Copy {
	/** Null while it loads, or when it cannot be read. */
	image: HTMLCanvasElement | null;
	drawnAt: number;
}

/** Small copies of the covers on screen, already cut to shape. They are only read when a map shows them. */
export class CoverStore {
	private readonly copies = new Map<string, Copy>();
	private readonly queue: (() => Promise<void>)[] = [];
	private loading = 0;

	constructor(
		private readonly app: App,
		private readonly onReady: () => void,
	) {}

	clear(): void {
		this.copies.clear();
		this.queue.length = 0;
	}

	/** Whether some image is still on its way. */
	get isBusy(): boolean {
		return this.loading > 0 || this.queue.length > 0;
	}

	/** Draws centered on (x, y). Returns false while the image is loading or cannot be read. */
	draw(
		ctx: CanvasRenderingContext2D,
		cover: Cover,
		shape: CoverShape,
		x: number,
		y: number,
		width: number,
		pixels: number,
	): boolean {
		const size = SIZES.find((candidate) => candidate >= pixels) ?? 192;
		const name = typeof cover === 'string' ? cover : `${cover.path}|${cover.stat.mtime}`;
		const key = `${name}|${shape}|${size}`;
		const now = performance.now();
		let copy = this.copies.get(key);
		if (!copy && this.hasRoom(now)) {
			copy = { image: null, drawnAt: now };
			this.copies.set(key, copy);
			this.queue.push(() => this.load(key, cover, shape, size));
			this.next();
		}
		if (copy) copy.drawnAt = now;
		// While zooming in, the smaller copy holds the place of the sharper one.
		const shown =
			copy?.image ?? SIZES.map((other) => this.copies.get(`${name}|${shape}|${other}`)?.image).find(Boolean);
		if (!shown) return false;
		const height = shape === 'disc' ? width : width * COVER_RATIO;
		ctx.drawImage(shown, x - width / 2, y - height / 2, width, height);
		return true;
	}

	/** Lets go of what left the screen. What is still on it never goes, or it would load again and again. */
	private hasRoom(now: number): boolean {
		if (this.copies.size < MAX_READY) return true;
		for (const [key, copy] of this.copies) if (now - copy.drawnAt > STALE) this.copies.delete(key);
		return this.copies.size < MAX_READY;
	}

	private next(): void {
		while (this.loading < MAX_LOADING) {
			// The last ones asked for are the ones on screen now.
			const task = this.queue.pop();
			if (!task) return;
			this.loading++;
			void task().finally(() => {
				this.loading--;
				this.next();
			});
		}
	}

	private async load(key: string, cover: Cover, shape: CoverShape, size: number): Promise<void> {
		try {
			const blob = await this.read(cover);
			if (!blob) return;
			// Read from memory, so the browser still lets the map be copied as an image.
			const url = URL.createObjectURL(blob);
			const image = new Image();
			image.src = url;
			try {
				await image.decode();
				const copy = this.copies.get(key);
				if (copy) copy.image = cut(image, shape, size);
				this.onReady();
			} finally {
				URL.revokeObjectURL(url);
			}
		} catch {
			// A broken image or a site that is gone: the note keeps a plain card.
		}
	}

	private async read(cover: Cover): Promise<Blob | null> {
		if (typeof cover !== 'string') {
			if (cover.stat.size > MAX_BYTES) return null;
			const data = await this.app.vault.readBinary(cover);
			return new Blob([data], { type: IMAGES[cover.extension.toLowerCase()] ?? '' });
		}
		const { arrayBuffer, headers } = await requestUrl({ url: cover });
		const type = Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '';
		if (!type.startsWith('image/') || arrayBuffer.byteLength > MAX_BYTES) return null;
		return new Blob([arrayBuffer], { type });
	}
}

function cut(image: HTMLImageElement, shape: CoverShape, size: number): HTMLCanvasElement | null {
	const canvas = createEl('canvas');
	canvas.width = size;
	canvas.height = Math.round(shape === 'disc' ? size : size * COVER_RATIO);
	const ctx = canvas.getContext('2d');
	const width = image.naturalWidth || size;
	const height = image.naturalHeight || size;
	if (!ctx) return null;
	ctx.beginPath();
	if (shape === 'disc') ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
	else ctx.roundRect(0, 0, canvas.width, canvas.height, size * 0.14);
	ctx.clip();
	const scale = Math.max(canvas.width / width, canvas.height / height);
	ctx.imageSmoothingQuality = 'high';
	// Faces and titles are usually near the top.
	ctx.drawImage(
		image,
		(canvas.width - width * scale) / 2,
		(canvas.height - height * scale) * 0.25,
		width * scale,
		height * scale,
	);
	return canvas;
}
