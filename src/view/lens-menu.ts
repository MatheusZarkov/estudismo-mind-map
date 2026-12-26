import { type App, Menu } from 'obsidian';
import { isSameLens, type Lens, suggestLensKeys } from '../core/lens';
import type { ProgressMode } from '../core/progress';
import { t } from '../i18n';
import { getPropertyNames } from '../integrations/internals';
import { PickModal, ProgressModal } from './dialogs';
import type { OnixHost } from './host';

/** Picks what the map is painted by, and what the rings measure. */
export function openLensMenu(
	app: App,
	event: MouseEvent,
	host: OnixHost,
	setLens: (lens: Lens | null) => void,
	toggleConnections: (() => void) | null,
): void {
	const { settings } = host;
	const menu = new Menu();
	const lens = (title: string, icon: string, value: Lens | null) =>
		menu.addItem((item) =>
			item
				.setSection('lens')
				.setTitle(title)
				.setIcon(icon)
				.setChecked(isSameLens(value, settings.lens))
				.onClick(() => setLens(value)),
		);

	menu.addItem((item) => item.setSection('lens').setTitle(t('lens.title')).setIsLabel(true));
	lens(t('lens.none-chosen'), 'circle-off', null);
	lens(t('lens.edited'), 'history', { kind: 'edited', key: '' });
	lens(t('lens.created'), 'calendar-plus', { kind: 'created', key: '' });
	lens(t('lens.tag'), 'tags', { kind: 'tag', key: '' });

	const keys = suggestLensKeys(app);
	const current = settings.lens?.kind === 'property' ? settings.lens.key : null;
	if (current && !keys.some((key) => key.toLowerCase() === current.toLowerCase())) keys.push(current);
	for (const key of keys) lens(key, 'text-cursor-input', { kind: 'property', key });
	menu.addItem((item) =>
		item
			.setSection('lens')
			.setTitle(t('lens.more'))
			.setIcon('search')
			.onClick(() =>
				new PickModal(app, t('rule.key'), getPropertyNames(app), (key) => setLens({ kind: 'property', key })).open(),
			),
	);

	const ring = (title: string, icon: string, mode: ProgressMode, onClick: () => void) =>
		menu.addItem((item) =>
			item
				.setSection('progress')
				.setTitle(title)
				.setIcon(icon)
				.setChecked(settings.progress === mode)
				.onClick(onClick),
		);
	const setMode = (mode: ProgressMode) => () => {
		settings.progress = mode;
		host.applySettings('filters');
	};
	menu.addItem((item) => item.setSection('progress').setTitle(t('progress.title')).setIsLabel(true));
	ring(t('progress.off'), 'circle-off', 'off', setMode('off'));
	ring(t('progress.tasks'), 'list-checks', 'tasks', setMode('tasks'));
	ring(t('progress.property'), 'circle-check', 'property', () => new ProgressModal(app, host).open());
	if (toggleConnections) {
		menu.addItem((item) =>
			item
				.setSection('links')
				.setTitle(t('links.show'))
				.setIcon('waypoints')
				.setChecked(settings.connections)
				.onClick(toggleConnections),
		);
	}
	menu.showAtMouseEvent(event);
}
