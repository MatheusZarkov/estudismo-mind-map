import type { App, HoverPopover, WorkspaceLeaf } from 'obsidian';

/**
 * Obsidian features without a public type. Every access goes through this file and
 * degrades to a no-op, so an Obsidian update cannot break the map.
 */
interface InternalApp {
	metadataTypeManager?: { getAllProperties?: () => Record<string, { name?: string }> };
	plugins?: { plugins?: Record<string, unknown> };
	setting?: { open?: () => void; openTabById?: (id: string) => unknown };
	internalPlugins?: {
		getEnabledPluginById?: (id: string) => unknown;
	};
}

interface InternalMetadataCache {
	isUserIgnored?: (path: string) => boolean;
	getFrontmatterPropertyValuesForKey?: (key: string) => string[];
}

export function getCommunityPlugin(app: App, id: string): unknown {
	return (app as unknown as InternalApp).plugins?.plugins?.[id] ?? null;
}

export function isPagePreviewEnabled(app: App): boolean {
	const plugins = (app as unknown as InternalApp).internalPlugins;
	return !plugins?.getEnabledPluginById || Boolean(plugins.getEnabledPluginById('page-preview'));
}

export function openSettingsTab(app: App, id: string): void {
	const setting = (app as unknown as InternalApp).setting;
	setting?.open?.();
	setting?.openTabById?.(id);
}

export function isUserIgnored(app: App, path: string): boolean {
	const cache = app.metadataCache as unknown as InternalMetadataCache;
	return cache.isUserIgnored?.(path) ?? false;
}

export function getPropertyNames(app: App): string[] {
	const infos = (app as unknown as InternalApp).metadataTypeManager?.getAllProperties?.();
	if (!infos) return [];
	return Object.entries(infos)
		.map(([key, info]) => info?.name ?? key)
		.sort((a, b) => a.localeCompare(b));
}

export function getPropertyValues(app: App, key: string): string[] {
	const cache = app.metadataCache as unknown as InternalMetadataCache;
	const values = cache.getFrontmatterPropertyValuesForKey?.(key) ?? [];
	return values.map((value) => String(value));
}

/** Updates the tab title after the map moves to another folder. */
export function refreshTabTitle(leaf: WorkspaceLeaf): void {
	(leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
	const { titleEl } = leaf.view as unknown as { titleEl?: HTMLElement };
	titleEl?.setText(leaf.view.getDisplayText());
}

/** Closes a page preview right away, instead of waiting for the pointer to leave it. */
export function closePopover(popover: HoverPopover | null): void {
	(popover as unknown as { hide?: () => void } | null)?.hide?.();
}
