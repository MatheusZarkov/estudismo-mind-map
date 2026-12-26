import type { App, TFile } from 'obsidian';
import { type PropertyChoice, type PropertyRow, propertyRows } from '../core/properties';
import { t } from '../i18n';

/** Rows already made, by the properties they came from. Obsidian replaces that object when the note changes. */
const known = new WeakMap<object, { choice: string; rows: PropertyRow[] | null }>();

/** What the balloon of a note says, or null when it has nothing to say. */
export function rowsOf(app: App, file: TFile, choice: PropertyChoice): PropertyRow[] | null {
	const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter;
	if (!frontmatter) return null;
	const stamp = choice.balloonAll ? '*' : choice.balloonKeys;
	const last = known.get(frontmatter);
	if (last?.choice === stamp) return last.rows;
	const rows = propertyRows(frontmatter, choice, { yes: t('balloon.yes'), no: t('balloon.no') });
	const made = { choice: stamp, rows: rows.length > 0 ? rows : null };
	known.set(frontmatter, made);
	return made.rows;
}
