import { luminance, type RGB, toHex, toRgb } from './color';

export interface Theme {
	dark: boolean;
	background: RGB;
	text: RGB;
	muted: RGB;
	faint: RGB;
	accent: RGB;
	success: RGB;
	warning: RGB;
	font: string;
	/** Font of a skin that writes like a machine. */
	mono: string;
	/** The map paints its own background, instead of showing the one of the app. */
	hasGround: boolean;
	paletteFromTheme: string[];
}

/** Resolves CSS variables to plain colors, whatever syntax the theme uses. */
export function readTheme(container: HTMLElement, paletteVariables: string[]): Theme {
	// Styled inline because Obsidian may load the plugin's stylesheet after opening the view.
	const probe = container.createDiv();
	probe.setCssStyles({ position: 'absolute', visibility: 'hidden', fontFamily: 'var(--font-interface)' });
	const canvas = createEl('canvas');
	canvas.width = canvas.height = 1;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	const styles = container.win.getComputedStyle(probe);

	const read = (variable: string): { rgb: RGB; alpha: number } => {
		probe.setCssStyles({ color: `var(${variable})` });
		if (!ctx) return { rgb: toRgb(styles.color), alpha: 1 };
		ctx.clearRect(0, 0, 1, 1);
		ctx.fillStyle = styles.color;
		ctx.fillRect(0, 0, 1, 1);
		const [r = 0, g = 0, b = 0, a = 255] = ctx.getImageData(0, 0, 1, 1).data;
		return { rgb: [r, g, b], alpha: a / 255 };
	};

	const dark = container.doc.body.hasClass('theme-dark');
	const primary = read('--background-primary');
	const text = read('--text-normal').rgb;
	// Translucent themes leave the background see-through, so guess a solid one to blend with.
	const background: RGB = primary.alpha > 0.5 ? primary.rgb : dark ? [28, 29, 34] : [250, 250, 250];
	probe.setCssStyles({ fontFamily: 'var(--font-monospace)' });
	const mono = styles.fontFamily || 'monospace';
	probe.setCssStyles({ fontFamily: 'var(--font-interface)' });
	const theme: Theme = {
		dark: luminance(background) < luminance(text),
		background,
		text,
		muted: read('--text-muted').rgb,
		faint: read('--text-faint').rgb,
		accent: read('--interactive-accent').rgb,
		success: read('--color-green').rgb,
		warning: read('--color-orange').rgb,
		font: styles.fontFamily || 'sans-serif',
		mono,
		hasGround: false,
		paletteFromTheme: paletteVariables.map((name) => toHex(read(name).rgb)),
	};
	probe.remove();
	return theme;
}
