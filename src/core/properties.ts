/** What the balloon of a note says: its properties, written the way people read them. */

export interface PropertyRow {
	name: string;
	/** Empty when the property has no value. */
	value: string;
}

export interface PropertyChoice {
	/** Names separated by commas, in the order they are shown. */
	balloonKeys: string;
	/** Shows everything the note has, whatever the names above. */
	balloonAll: boolean;
}

export interface Words {
	yes: string;
	no: string;
}

export function splitKeys(text: string): string[] {
	return text
		.split(',')
		.map((key) => key.trim().toLowerCase())
		.filter((key) => key !== '');
}

export function hasBalloons({ balloonKeys, balloonAll }: PropertyChoice): boolean {
	return balloonAll || splitKeys(balloonKeys).length > 0;
}

/** Links become their names, lists become commas, and line breaks become spaces. */
export function readable(value: unknown, words: Words): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'boolean') return value ? words.yes : words.no;
	if (typeof value === 'number') return String(value);
	if (typeof value === 'string') return plain(value);
	if (Array.isArray(value)) {
		return value
			.map((item) => readable(item, words))
			.filter((item) => item !== '')
			.join(', ');
	}
	return JSON.stringify(value) ?? '';
}

function plain(text: string): string {
	return text
		.replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target: string, alias?: string) => {
			const name = target.split('#')[0]?.split('/').pop()?.replace(/\.md$/i, '');
			return alias?.trim() || name || target;
		})
		.replace(/!?\[([^\]]+)\]\([^)\s]*\)/g, '$1')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Rows for one note. Chosen properties only show up with a value, because an empty balloon says
 * nothing. Asked for all of them, the empty ones are listed too.
 */
export function propertyRows(
	frontmatter: Record<string, unknown> | null | undefined,
	choice: PropertyChoice,
	words: Words,
): PropertyRow[] {
	if (!frontmatter) return [];
	const names = Object.keys(frontmatter).filter((name) => !isPosition(name, frontmatter[name]));
	const row = (name: string): PropertyRow => ({ name, value: readable(frontmatter[name], words) });
	if (choice.balloonAll) return names.map(row);
	const rows: PropertyRow[] = [];
	for (const key of new Set(splitKeys(choice.balloonKeys))) {
		const name = names.find((item) => item.toLowerCase() === key);
		if (name === undefined) continue;
		const found = row(name);
		if (found.value !== '') rows.push(found);
	}
	return rows;
}

/** Older versions of Obsidian keep the place of the properties in the text among the properties. */
function isPosition(name: string, value: unknown): boolean {
	return name === 'position' && typeof value === 'object' && value !== null && 'start' in value && 'end' in value;
}
