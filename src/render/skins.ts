import { backdropOf, type LineStyle, type OnixSettings, type SkinName } from '../settings/settings';
import { contrastBetween, luminance, mix, type RGB } from './color';
import type { Theme } from './theme';

/** What is drawn behind the map. The last three only come with a skin. */
export type Ground = 'none' | 'dots' | 'grid' | 'plan' | 'haze' | 'sky';

interface Skin {
	lines: LineStyle;
	ground: Ground;
	/** Colors of its own, for skins that look the same in light and dark themes. */
	colors: { background: RGB; text: RGB; muted: RGB; accent?: RGB } | null;
	isMono?: boolean;
	/** Least contrast between a folder color and the background. */
	contrast: number;
}

const SKIN_PARTS: Record<SkinName, Skin> = {
	classic: { lines: 'curve', ground: 'dots', colors: null, contrast: 0 },
	neon: {
		lines: 'curve',
		ground: 'grid',
		colors: { background: [10, 11, 20], text: [234, 238, 255], muted: [138, 146, 178] },
		contrast: 4,
	},
	paper: {
		lines: 'curve',
		ground: 'dots',
		colors: { background: [250, 246, 236], text: [44, 44, 56], muted: [112, 108, 106] },
		contrast: 2.2,
	},
	blueprint: {
		lines: 'metro',
		ground: 'plan',
		colors: { background: [19, 62, 118], text: [236, 244, 255], muted: [160, 193, 230], accent: [255, 214, 102] },
		isMono: true,
		contrast: 3.6,
	},
	glass: { lines: 'curve', ground: 'haze', colors: null, contrast: 0 },
	stars: {
		lines: 'straight',
		ground: 'sky',
		colors: { background: [9, 12, 28], text: [230, 235, 252], muted: [146, 157, 196] },
		contrast: 4,
	},
};

/** The theme of the app, as seen through a skin. */
export function dress(theme: Theme, name: SkinName): Theme {
	const { colors, isMono } = SKIN_PARTS[name] ?? SKIN_PARTS.classic;
	if (!colors) return theme;
	return {
		...theme,
		...colors,
		accent: colors.accent ?? legible(theme.accent, colors.background, colors.text, 2.6),
		faint: mix(colors.muted, colors.background, 0.4),
		dark: luminance(colors.background) < luminance(colors.text),
		font: isMono ? theme.mono : theme.font,
		hasGround: true,
	};
}

export function linesOf({ lines, skin }: Pick<OnixSettings, 'lines' | 'skin'>): LineStyle {
	return lines === 'auto' ? (SKIN_PARTS[skin] ?? SKIN_PARTS.classic).lines : lines;
}

export function groundOf(settings: Pick<OnixSettings, 'backdrop' | 'backdropSkin' | 'skin'>): Ground {
	const chosen = backdropOf(settings);
	return chosen === 'auto' ? (SKIN_PARTS[settings.skin] ?? SKIN_PARTS.classic).ground : chosen;
}

/** The color of a folder, moved toward the text just enough to be seen over the background of the skin. */
export function toneFor(color: RGB, skin: SkinName, theme: Theme): RGB {
	return legible(color, theme.background, theme.text, (SKIN_PARTS[skin] ?? SKIN_PARTS.classic).contrast);
}

function legible(color: RGB, background: RGB, text: RGB, contrast: number): RGB {
	for (let amount = 0; amount < 1; amount += 0.1) {
		const candidate = amount === 0 ? color : mix(color, text, amount);
		if (contrastBetween(candidate, background) >= contrast) return candidate;
	}
	return text;
}
