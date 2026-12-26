export type RGB = [number, number, number];

export const PALETTES: Record<string, string[]> = {
	aurora: ['#7c6cf2', '#22b3a6', '#e8a33d', '#e0689a', '#4a9fe8', '#84bb4c', '#f0795b', '#b07cf0'],
	onyx: ['#8b93a7', '#a9adba', '#737c91', '#9a8f9e', '#7f95a3', '#b3aaa0', '#868ca0', '#9ba6a0'],
	ocean: ['#1f8fe0', '#17b3c4', '#4f7df0', '#2bbf9c', '#6aa9f4', '#0fa3b1', '#7a8ff5', '#39c2d7'],
	sunset: ['#ff6b5e', '#ff9f45', '#f7567c', '#c86dd7', '#f5b942', '#e8505b', '#a066d3', '#ff8364'],
	forest: ['#4caf7a', '#8fb84e', '#2f9e8f', '#c2a14d', '#6bbf59', '#3d8f6f', '#a8b545', '#b98b5a'],
	candy: ['#ff7eb6', '#5fd4c1', '#f7c04a', '#9b8cff', '#66c4f7', '#ff9f80', '#93d975', '#d98cf5'],
	neon: ['#00d5ee', '#ff2e97', '#9be52d', '#ffb300', '#9d5cff', '#00e695', '#ff5c5c', '#3d8bff'],
};

/** Built from the active theme's own color variables. */
export const THEME_PALETTE = 'theme';
export const THEME_COLOR_VARIABLES = [
	'--color-purple',
	'--color-cyan',
	'--color-orange',
	'--color-pink',
	'--color-blue',
	'--color-green',
	'--color-red',
	'--color-yellow',
];

export const SWATCHES = [
	'#e5484d', '#f0795b', '#e8a33d', '#d9c13b', '#84bb4c', '#3aa76d',
	'#22b3a6', '#39c2d7', '#4a9fe8', '#4f6df0', '#7c6cf2', '#b07cf0',
	'#d05fc9', '#e0689a', '#b98b5a', '#8b93a7', '#5d6475', '#d8dbe2',
];

const parsed = new Map<string, RGB>();

/** Parses `#rgb`, `#rrggbb` and `rgb()`. Anything else becomes neutral gray. */
export function toRgb(color: string): RGB {
	const known = parsed.get(color);
	if (known) return known;
	let result: RGB = [136, 136, 136];
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(color.trim());
	const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color.trim());
	if (hex?.[1]) {
		const digits = hex[1].length === 3 ? hex[1].replace(/./g, (digit) => digit + digit) : hex[1];
		const value = parseInt(digits, 16);
		result = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
	} else if (rgb) {
		result = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
	}
	if (parsed.size > 4000) parsed.clear();
	parsed.set(color, result);
	return result;
}

export function toHex([r, g, b]: RGB): string {
	const value = (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
	return '#' + value.toString(16).padStart(6, '0');
}

export function rgba([r, g, b]: RGB, alpha: number): string {
	return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${alpha.toFixed(3)})`;
}

export function mix(from: RGB, to: RGB, amount: number): RGB {
	return [
		from[0] + (to[0] - from[0]) * amount,
		from[1] + (to[1] - from[1]) * amount,
		from[2] + (to[2] - from[2]) * amount,
	];
}

export function luminance([r, g, b]: RGB): number {
	const channel = (value: number) => {
		const unit = value / 255;
		return unit <= 0.03928 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4);
	};
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** From 1, the same color, to 21, black on white. */
export function contrastBetween(a: RGB, b: RGB): number {
	const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
	return (high + 0.05) / (low + 0.05);
}

const INK: RGB = [22, 23, 29];
const PAPER: RGB = [255, 255, 255];

/** The more readable of near-black and white over the given color. */
export function contrastOn(color: RGB): RGB {
	const light = luminance(color);
	const onPaper = 1.05 / (light + 0.05);
	const onInk = (light + 0.05) / (luminance(INK) + 0.05);
	// White is favored a little: saturated mid tones look muddy with dark text.
	return onPaper * 1.35 >= onInk ? PAPER : INK;
}
