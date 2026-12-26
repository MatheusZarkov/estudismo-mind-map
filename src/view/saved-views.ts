import { type App, Menu, Notice } from 'obsidian';
import { t } from '../i18n';
import type { SavedView } from '../settings/settings';
import { FilterModal, NameModal } from './dialogs';
import type { MapSurface } from './surface';

/** Names of the block that draws a map inside a note. The second one is from when the plugin was called OnixGraph. */
export const BLOCK_LANGUAGES = ['estudismo-mind-map', 'onixgraph'] as const;

/** The block that draws a view inside a note. */
export function embedCode(view: SavedView | null): string {
	return [`\`\`\`${BLOCK_LANGUAGES[0]}`, ...(view ? [`view: ${view.name}`] : []), 'height: 420', '```', ''].join('\n');
}

/** Opens, stores and changes named maps. */
export function openViewsMenu(app: App, event: MouseEvent, surface: MapSurface): void {
	const { host } = surface;
	const { views } = host.settings;
	const { saved } = host;
	const menu = new Menu();
	const action = (section: string, title: string, icon: string, onClick: () => void) =>
		menu.addItem((item) => item.setSection(section).setTitle(title).setIcon(icon).onClick(onClick));

	menu.addItem((item) =>
		item
			.setSection('views')
			.setTitle(t('views.whole'))
			.setIcon('network')
			.setChecked(saved === null)
			.onClick(() => surface.leaveSaved()),
	);
	for (const view of views) {
		menu.addItem((item) =>
			item
				.setSection('views')
				.setTitle(view.name)
				.setIcon('bookmark')
				.setChecked(view.id === saved?.id)
				.onClick(() => surface.openSaved(view)),
		);
	}

	action('save', t('views.save'), 'bookmark-plus', () =>
		new NameModal(app, t('views.save'), '', (name) => {
			const view = surface.captureView(name);
			views.push(view);
			host.viewsChanged();
			surface.openSaved(view);
			new Notice(t('views.saved', { name }));
		}).open(),
	);
	action('save', t('views.filters'), 'filter', () =>
		new FilterModal(app, host, saved ? t('views.filters.of', { name: saved.name }) : t('settings.filters')).open(),
	);

	if (saved) {
		const { name } = saved;
		action('current', t('views.update', { name }), 'save', () => {
			Object.assign(saved, surface.captureView(name), { id: saved.id });
			host.viewsChanged();
			surface.openSaved(saved);
			new Notice(t('views.saved', { name }));
		});
		action('current', t('views.rename'), 'pencil', () =>
			new NameModal(app, t('views.rename'), name, (next) => {
				saved.name = next;
				host.viewsChanged();
				surface.refresh();
			}).open(),
		);
		action('current', t('views.copy'), 'code', () => {
			navigator.clipboard.writeText(embedCode(saved)).then(
				() => new Notice(t('views.copied')),
				() => new Notice(t('notice.copy-failed')),
			);
		});
		menu.addItem((item) =>
			item
				.setSection('danger')
				.setTitle(t('views.delete', { name }))
				.setIcon('trash-2')
				.setWarning(true)
				.onClick(() => {
					const index = views.findIndex((view) => view.id === saved.id);
					if (index >= 0) views.splice(index, 1);
					surface.leaveSaved();
					host.viewsChanged();
				}),
		);
	}
	menu.showAtMouseEvent(event);
}
