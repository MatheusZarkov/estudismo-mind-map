import { getIcon } from 'obsidian';
import type { IconizeBridge } from '../integrations/iconize';

const SIZES = [32, 64, 128];
const MAX_ENTRIES = 1200;

/** Turns SVG icons into small bitmaps, tinted and cached, so drawing stays cheap. */
export class IconStore {
	private bitmaps = new Map<string, HTMLCanvasElement | null>();
	private sources = new Map<string, Promise<string | null>>();

	constructor(
		private readonly iconize: IconizeBridge,
		private readonly onReady: () => void,
	) {}

	clear(): void {
		this.bitmaps.clear();
		this.sources.clear();
	}

	/** Draws centered on (x, y). Returns false while the icon is loading or missing. */
	draw(
		ctx: CanvasRenderingContext2D,
		id: string,
		color: string,
		x: number,
		y: number,
		size: number,
		pixels: number,
	): boolean {
		if (id.startsWith('emoji:')) {
			ctx.font = `${size * 0.86}px sans-serif`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.fillText(id.slice(6), x, y + size * 0.05);
			return true;
		}
		const bucket = SIZES.find((candidate) => candidate >= pixels) ?? 128;
		const key = `${id}|${color}|${bucket}`;
		const bitmap = this.bitmaps.get(key);
		if (bitmap === undefined) {
			if (this.bitmaps.size > MAX_ENTRIES) this.bitmaps.clear();
			this.bitmaps.set(key, null);
			void this.rasterize(key, id, color, bucket);
			return false;
		}
		if (!bitmap) return false;
		ctx.drawImage(bitmap, x - size / 2, y - size / 2, size, size);
		return true;
	}

	private async rasterize(key: string, id: string, color: string, size: number): Promise<void> {
		let source = this.sources.get(id);
		if (!source) {
			source = id.startsWith('lucide:')
				? Promise.resolve(getIcon(id.replace(':', '-'))?.outerHTML ?? null)
				: this.iconize.load(id);
			this.sources.set(id, source);
		}
		const markup = await source;
		const url = markup && tint(markup, color, size);
		if (!url) return;
		const image = new Image();
		image.onload = () => {
			const canvas = createEl('canvas');
			canvas.width = size;
			canvas.height = size;
			canvas.getContext('2d')?.drawImage(image, 0, 0, size, size);
			this.bitmaps.set(key, canvas);
			this.onReady();
		};
		// As an image source the SVG cannot run scripts or load anything.
		image.src = url;
	}
}

function tint(markup: string, color: string, size: number): string | null {
	const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
	const svg = parsed.documentElement;
	if (svg.nodeName !== 'svg' || parsed.querySelector('parsererror')) return null;
	if (!svg.hasAttribute('viewBox')) {
		const width = parseFloat(svg.getAttribute('width') ?? '') || 24;
		const height = parseFloat(svg.getAttribute('height') ?? '') || 24;
		svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
	}
	svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	svg.setAttribute('width', String(size));
	svg.setAttribute('height', String(size));
	svg.setAttribute('color', color);
	// Icons without paint of their own would come out black.
	if (!svg.hasAttribute('fill') && !svg.hasAttribute('stroke')) svg.setAttribute('fill', 'currentColor');
	const text = new XMLSerializer().serializeToString(svg);
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}
