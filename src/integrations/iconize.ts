import { type App, getIcon } from 'obsidian';
import { getCommunityPlugin } from './internals';

interface IconizeRule {
	rule: string;
	icon: string;
	color?: string;
	useFilePath?: boolean;
	order?: number;
	for?: 'everything' | 'files' | 'folders';
}

interface IconizeSettings {
	iconPacksPath?: string;
	iconColor?: string | null;
	rules?: IconizeRule[];
	iconInFrontmatterEnabled?: boolean;
	iconInFrontmatterFieldName?: string;
	iconColorInFrontmatterFieldName?: string;
}

interface IconizePlugin {
	getData?: () => Record<string, unknown>;
	getSettings?: () => IconizeSettings;
	api?: {
		getIconByName?: (name: string) => { svgElement?: string } | null;
		getEventEmitter?: () => { once?: (event: string, callback: () => void) => void };
	};
}

export interface IconizeIcon {
	name: string | null;
	color: string | null;
}

/** Characters that only modify or join emoji: joiner, variation selector and keycap. */
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f|\u20e3|[#*0-9])+$/u;

export function isEmoji(text: string): boolean {
	return EMOJI.test(text) && !/^[#*0-9]+$/.test(text);
}

function text(value: unknown): string | null {
	return typeof value === 'string' && value !== '' ? value : null;
}

/** Reads icons and colors set with the Iconize plugin. Never writes to it. */
export class IconizeBridge {
	private rules: { rule: IconizeRule; pattern: RegExp | null }[] = [];
	private data: Record<string, unknown> = {};
	private settings: IconizeSettings = {};
	private packs: Map<string, string> | null = null;

	constructor(private readonly app: App) {}

	private get plugin(): IconizePlugin | null {
		return getCommunityPlugin(this.app, 'obsidian-icon-folder') as IconizePlugin | null;
	}

	get available(): boolean {
		return this.plugin !== null;
	}

	/** Takes a snapshot, so looking up hundreds of nodes stays cheap. */
	refresh(): void {
		const plugin = this.plugin;
		try {
			this.data = plugin?.getData?.() ?? {};
			this.settings = plugin?.getSettings?.() ?? {};
		} catch {
			this.data = {};
			this.settings = {};
		}
		const rules = [...(this.settings.rules ?? [])];
		rules.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
		this.rules = rules.map((rule) => {
			try {
				return { rule, pattern: new RegExp(rule.rule) };
			} catch {
				return { rule, pattern: null };
			}
		});
	}

	onIconsLoaded(callback: () => void): void {
		try {
			this.plugin?.api?.getEventEmitter?.().once?.('allIconsLoaded', callback);
		} catch {
			// Older Iconize versions have no event emitter. Icons still load on demand.
		}
	}

	lookup(path: string, isFolder: boolean, frontmatter: Record<string, unknown> | null): IconizeIcon {
		let name: string | null = null;
		let color: string | null = null;

		if (path !== 'settings' && path !== 'migrated') {
			const entry = this.data[path];
			if (typeof entry === 'string') {
				name = entry;
			} else if (entry && typeof entry === 'object') {
				const detail = entry as { iconName?: unknown; iconColor?: unknown };
				name = text(detail.iconName);
				color = text(detail.iconColor);
			}
		}
		if (frontmatter && this.settings.iconInFrontmatterEnabled) {
			name = text(frontmatter[this.settings.iconInFrontmatterFieldName ?? 'icon']) ?? name;
			color = text(frontmatter[this.settings.iconColorInFrontmatterFieldName ?? 'iconColor']) ?? color;
		}
		if (!name) {
			const match = this.rules.find(({ rule, pattern }) => {
				if (rule.for === 'files' && isFolder) return false;
				if (rule.for === 'folders' && !isFolder) return false;
				const subject = rule.useFilePath ? path : (path.split('/').pop() ?? path);
				return pattern ? pattern.test(subject) : subject.includes(rule.rule);
			});
			if (match) {
				name = text(match.rule.icon);
				color ??= text(match.rule.color);
			}
		}
		return { name, color };
	}

	/** SVG source for an Iconize icon name such as `LiHome` or `TiBooks`. */
	async load(name: string): Promise<string | null> {
		try {
			const svg = this.plugin?.api?.getIconByName?.(name)?.svgElement;
			if (svg) return svg;
		} catch {
			// Falls through to the icon files.
		}
		const boundary = name.slice(1).search(/[A-Z0-9(]/) + 1;
		if (boundary < 1) return null;
		const prefix = name.slice(0, boundary);
		const icon = name.slice(boundary);
		if (prefix === 'Li') {
			const id = icon.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
			const element = getIcon(id);
			if (element) return element.outerHTML;
		}
		return this.loadFromPack(prefix, icon);
	}

	private async loadFromPack(prefix: string, icon: string): Promise<string | null> {
		const base = this.settings.iconPacksPath;
		if (!base) return null;
		// Icon packs live in the configuration folder, which the vault API does not index.
		const { adapter } = this.app.vault;
		try {
			this.packs ??= new Map(
				(await adapter.list(base)).folders.map((folder) => {
					const pack = folder.split('/').pop() ?? folder;
					return [packPrefix(pack), folder] as const;
				}),
			);
			const folder = this.packs.get(prefix);
			if (!folder) return null;
			const path = `${folder}/${icon}.svg`;
			return (await adapter.exists(path)) ? await adapter.read(path) : null;
		} catch {
			return null;
		}
	}
}

/** Same naming scheme as Iconize: `tabler-icons` becomes `Ti`. */
function packPrefix(pack: string): string {
	if (pack.includes('-')) {
		const [first = '', ...rest] = pack.split('-');
		return first.charAt(0).toUpperCase() + rest.map((part) => part.charAt(0).toLowerCase()).join('');
	}
	return pack.charAt(0).toUpperCase() + pack.charAt(1).toLowerCase();
}
