<div align="center">

# Estudismo Mind Map

**Your folders, as a living mind map.**

An [Obsidian](https://obsidian.md) plugin that turns the folders you already have into a map you can open, drag, color and explore.

![Obsidian 1.13+](https://img.shields.io/badge/Obsidian-1.13%2B-7c3aed) ![Version 1.5.3](https://img.shields.io/badge/version-1.5.3-22b3a6) ![License: MIT](https://img.shields.io/badge/license-MIT-4a9fe8)

<img src="docs/images/demo.webp" alt="Opening folders on the map, dragging a branch, then switching looks and layouts" width="100%">

[Get started](#get-started) · [Looks](#six-looks-one-click) · [Lenses](#ask-your-vault-a-question) · [Controls](#controls) · [Guide](#guide) · [Privacy](#your-files-stay-yours)

</div>

---

You spent years putting notes into folders. Then you open the file list and all you see is a list.

Estudismo Mind Map draws that structure instead. Every folder is a branch, every note is a leaf, and nothing needs to be tagged, linked or set up first. Click to open a branch, point at a note to read it, drag things around until the map looks the way you think.

<img src="docs/images/overview.webp" alt="A vault called Field Notes drawn as a mind map, with a soft area of color behind each main branch" width="100%">

## Four ways to lay it out

Same vault, same colors, four shapes. The map moves smoothly from one to the next.

<table>
<tr>
<td width="50%"><img src="docs/images/layout-mindmap.webp" alt="Mind map layout"><br><b>Mind map</b>: branches on both sides of the center</td>
<td width="50%"><img src="docs/images/layout-tree.webp" alt="Tree layout"><br><b>Tree</b>: everything flows to the right</td>
</tr>
<tr>
<td><img src="docs/images/layout-radial.webp" alt="Radial layout"><br><b>Radial</b>: the vault as a sunburst</td>
<td><img src="docs/images/layout-organic.webp" alt="Organic layout"><br><b>Organic</b>: nodes find their own place</td>
</tr>
</table>

## Six looks, one click

A look changes shapes, lines and background together. Your folders keep their own colors in all of them.

<table>
<tr>
<td width="33%"><img src="docs/images/look-classic.webp" alt="Classic look"><br><b>Classic</b></td>
<td width="33%"><img src="docs/images/look-neon.webp" alt="Neon look"><br><b>Neon</b></td>
<td width="33%"><img src="docs/images/look-paper.webp" alt="Paper look"><br><b>Paper</b></td>
</tr>
<tr>
<td><img src="docs/images/look-blueprint.webp" alt="Blueprint look"><br><b>Blueprint</b></td>
<td><img src="docs/images/look-glass.webp" alt="Glass look"><br><b>Glass</b></td>
<td><img src="docs/images/look-constellation.webp" alt="Constellation look"><br><b>Constellation</b></td>
</tr>
</table>

Then pick the lines you like best, in any look:

<table>
<tr>
<td width="25%"><img src="docs/images/lines-curve.webp" alt="Curved lines"><br><b>Curve</b></td>
<td width="25%"><img src="docs/images/lines-straight.webp" alt="Straight lines"><br><b>Straight</b></td>
<td width="25%"><img src="docs/images/lines-metro.webp" alt="Subway map lines"><br><b>Subway map</b></td>
<td width="25%"><img src="docs/images/lines-branch.webp" alt="Tree branch lines"><br><b>Tree branch</b></td>
</tr>
</table>

<img align="right" width="300" src="docs/images/appearance.webp" alt="The appearance panel, with looks, palettes, lines, alignment and sliders">

All of it lives in one panel, the last button on the map toolbar:

- **Seven palettes**, plus a color of your own for any node.
- **Color rules**, such as "status is active: green".
- **Colored areas** behind each main branch.
- **Size by content**, so fuller folders look fuller.
- **Light on the lines**, running from the center to whatever you point at.
- **Alignment** to the left, center or right, like text in a document.
- **Elasticity**, from calm to bouncy.

<br clear="right">

## Ask your vault a question

### What is still a draft?

A **lens** repaints the whole map by one property, by tag, or by how recently notes were edited or created. The strip under each folder shows the mix of what is inside, even while it is closed. Click a value in the legend to light up only the notes that match.

<img src="docs/images/lens.webp" alt="The map painted by the status property, with a legend that counts active, done and draft notes" width="100%">

### What does this note connect to?

Folders say where a note lives. Links say what it is about. Turn on **All connections** to see both at once, then point at a note to follow its links across the vault. Closed folders gather the links of what they hide, and notes without any link get a mark of their own.

<img src="docs/images/connections.webp" alt="Pointing at the note Concept lights up its 14 connections and dims the rest of the map" width="100%">

### How far along am I?

**Progress rings** fill up around each folder, by checked tasks or by a property such as "status is done".

<img src="docs/images/progress.webp" alt="Rings around folders and notes showing how many tasks are checked" width="100%">

## Read and write without leaving the map

**Peek inside.** Hold `Ctrl` (`Cmd` on macOS) over a note. It opens in the same preview Obsidian uses everywhere else.

<img src="docs/images/preview.webp" alt="A native Obsidian preview of the note Kyoto, opened from the map" width="100%">

**See what matters at a glance.** Choose a property, such as a summary or a date, and it shows up in a balloon when you point at a note. No key to hold. Or keep every balloon open and read a whole folder at once.

<img src="docs/images/balloons.webp" alt="A Travel folder where every note has a balloon beside it with its summary and its date" width="100%">

**Build as you think.** `Tab` creates something inside the selected node, `Enter` creates something next to it, `F2` renames. They are real notes and folders, not drawings.

<img src="docs/images/create.webp" alt="Typing the name of a new note directly on the map" width="100%">

**Bring your covers.** Books, films, recipes, trips: notes with an image in their properties can wear it on the map.

<img src="docs/images/covers.webp" alt="A Books folder where every note shows its cover" width="100%">

**Put a map in a note.** A small code block becomes a live map, great for a home page or a project page.

<img src="docs/images/note-map.webp" alt="A note called Home with a live map of the Projects folder inside it" width="100%">

## Get started

You need Obsidian 1.13 or newer.

1. Open [Estudismo Mind Map in the Obsidian Community directory](https://community.obsidian.md/plugins/estudismo-mind-map) and click **Add to Obsidian**.
2. In Obsidian, choose **Install**, then **Enable**.
3. Click the map icon in the ribbon, or run **Estudismo Mind Map: Open mind map** from the command palette.

You can also right-click any folder and choose **Open in mind map** to start from there.

<details>
<summary><b>Install it by hand</b></summary>

<br>

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/MatheusZarkov/estudismo-mind-map/releases/latest).
2. Put the three files in `<your vault>/.obsidian/plugins/estudismo-mind-map/`. Create the folder if it is not there.
3. In Obsidian, go to **Settings → Community plugins** and turn on **Estudismo Mind Map**.

</details>

## Controls

| To do this | Do this |
| --- | --- |
| Open or close a folder | Click |
| Focus on a folder | Double-click, or `Ctrl/Cmd` + click |
| Go back | Use the trail at the top of the map |
| Open a note | Click (`Ctrl/Cmd` + click for a new tab) |
| Read the properties of a note | Hover, after choosing them in the settings |
| Preview a note | `Ctrl/Cmd` + hover, or select it and press `Space` |
| Search | `Ctrl/Cmd` + `F`, or `/` |
| Create inside, create beside | `Tab`, `Enter` |
| Rename | `F2` |
| Open the selected note | `Ctrl/Cmd` + `Enter` |
| Reposition a node | Drag it (on touch, hold it first) |
| Move a file or folder for real | `Shift` + drag onto a folder |
| Move around | Drag the background |
| Zoom | Scroll or pinch |
| See the whole map | `0`, or double-click the background |
| Colors and more actions | Right-click (on touch, hold and let go) |

A dragged node stays where you leave it, separately in each layout. Drag a main branch across the center and it switches sides. **Tidy up positions** puts everything back.

## Guide

<details>
<summary><b>Saved views</b></summary>

<br>

A view keeps the focused folder, layout, filters, lens, colors and look under a name. Save one from the bookmark button on the toolbar. Each view gets its own command, so you can give it a hotkey: one for this week's projects, another for your reading list.

</details>

<details>
<summary><b>Maps inside notes</b></summary>

<br>

````markdown
```estudismo-mind-map
folder: Projects
layout: mindmap
depth: 2
height: 430
```
````

| Option | What it takes |
| --- | --- |
| `view` | Name of a saved view |
| `folder` | Folder to start from |
| `layout` | `mindmap`, `tree`, `radial` or `organic` |
| `lens` | A property name, `edited`, `created` or `tags` |
| `connections` | `on` or `off`, to show the links between notes |
| `depth` | How many levels start open |
| `height` | Height in pixels |

The command **Insert map in the note** writes the block for you. Exploring a map inside a note changes nothing outside it.

</details>

<details>
<summary><b>Creating notes and folders</b></summary>

<br>

Point at a node and press `Tab`. Type a name and press `Enter` to create a note, or end the name with `/` to create a folder. `Tab` again creates it and goes one level deeper, and `Esc` cancels. Adding a child to a note turns it into a folder with the note inside.

If you would rather have `Enter` open the selected note, turn off **Create and rename with the keyboard** in the settings.

</details>

<details>
<summary><b>Hiding what you do not need</b></summary>

<br>

In **Settings → Estudismo Mind Map → Hidden notes and folders**, add a filter by property, folder, name or tag. For a property such as `status`, pick a condition and type the value. Names and values from your vault are suggested as you type, and every filter shows how many items it reaches.

Files and folders you excluded in **Settings → Files and links** stay out of the map too.

</details>

<details>
<summary><b>Looks and lines</b></summary>

<br>

If you choose a line style yourself, it stays when you change looks, until you pick the usual line of the look again. The command **Switch to next look** goes through all six, and saved views remember theirs.

</details>

<details>
<summary><b>Property balloons</b></summary>

<br>

In **Settings → Estudismo Mind Map → Properties of the notes**, type the properties you want to read. Names from your vault are suggested as you type, and commas separate more than one. Point at a note and they show up in a balloon.

- **Show all properties** lists everything the note has, even what is empty.
- **Always show the balloon** keeps them open on the map. In the mind map and tree layouts, the notes move apart to make room. In the radial and organic layouts, a balloon shows where it covers nothing, so zoom in to see more of them.

Balloons on the map cut long texts short. Point at the note to read the rest.

</details>

<details>
<summary><b>Covers</b></summary>

<br>

Turn on **Note covers** in the appearance panel. Estudismo Mind Map looks for an image in properties such as `cover`, `image`, `poster` and `banner`, and you can change that list in the settings. It reads links such as `[[photo.png]]`, file paths and, if you allow it, web addresses. While the map shows attachments, images show themselves.

</details>

<details>
<summary><b>Aligning nodes</b></summary>

<br>

Click the magnet on the toolbar and choose left, center or right. On a phone, the option is in the layout menu. It works in the mind map and tree layouts, and each group of siblings gets a line of its own.

While a column is aligned, dragging a node up or down moves it among its siblings, which step aside for it. Pulling it sideways does nothing: it goes back to the line. Choose **Free** to place nodes anywhere again, and the ones you had moved before return to those places.

</details>

<details>
<summary><b>Connections between notes</b></summary>

<br>

A line between two folders stands for every link between the notes inside them, and gets thicker with more links. Open the folders to see which notes they are.

The panel at the bottom counts linked notes and notes without links. Click one of the two to light up only those notes and the folders that hold them. Links to pictures and other attachments count only while the map shows attachments.

A note that links to everything, such as an index, makes every other note look linked. Hide it with a filter and its links stop counting.

</details>

<details>
<summary><b>Previews without holding a key</b></summary>

<br>

Previews come from the **Page preview** core plugin. To see them just by hovering, go to **Settings → Page preview** and turn off the key requirement for Estudismo Mind Map.

</details>

<details>
<summary><b>Icons</b></summary>

<br>

If you use the [Iconize](https://github.com/FlorianWoelki/obsidian-iconize) plugin, its icons and colors show up on the map, as in the pictures on this page. Without it, Estudismo Mind Map uses simple folder icons.

</details>

<details>
<summary><b>Very big folders and vaults</b></summary>

<br>

Turn on **Split big folders into columns** in the settings to see long lists of notes as a block instead of one tall column. It works in the mind map and tree layouts.

In tests on a desktop computer, a map with almost 5,000 open nodes ran at around 30 to 45 frames per second.

</details>

## Your files stay yours

- **Nothing is collected.** Estudismo Mind Map has no analytics and no account.
- **No network by default.** The only thing that can use the network is **Download covers from the web**, which is off until you turn it on. When it is on, the map downloads the images whose web addresses are in the cover properties of your notes, straight from the sites they point to.
- **Your notes are not edited.** Colors, positions, views and filters live in the plugin's own data file. The one thing written into a note is the map block, when you run **Insert map in the note**.
- **Files change only when you ask.** They are created, renamed or moved with `Tab`, `Enter`, `F2`, the right-click menu, or `Shift` + drag, which has an undo button right after. The keyboard and drag actions can be turned off.
- **Links are handled by Obsidian.** Renaming and moving update the links in other notes according to your own choice in **Settings → Files and links**.
- **Obsidian's own file actions**, such as delete, are also in the right-click menu.
- **Copy map as image** writes an image to your clipboard.
- With Iconize installed, Estudismo Mind Map reads its settings and icon files. It never changes them.

## Questions

**Does it replace the graph view?**
No. The graph view shows how notes link to each other. Estudismo Mind Map shows where they live, and can draw the links on top.

**Do I have to reorganize my vault?**
No. It reads the folders you have. If the map shows you something worth moving, you can do it right there.

**Does it work on phones and tablets?**
It has touch gestures and a layout for small screens, tried so far in phone and tablet sized windows on a computer. If you use it on a real device, please [tell me how it went](https://github.com/MatheusZarkov/estudismo-mind-map/issues).

**Which languages does it speak?**
English and Brazilian Portuguese, following the language of Obsidian.

**I used it when it was called OnixGraph. What do I do?**
Copy `data.json` from `.obsidian/plugins/onixgraph/` to `.obsidian/plugins/estudismo-mind-map/` to keep your settings, then remove the old plugin. Maps inside notes keep working.

## Development

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
npm run dev     # rebuilds on every change
npm run build   # type check and production build
npm run lint
npm test
```

It is written in TypeScript and drawn on a plain canvas, with its own spring physics and no runtime dependencies.

Found a bug or have an idea? [Open an issue](https://github.com/MatheusZarkov/estudismo-mind-map/issues).

## License

[MIT](LICENSE). The vault in the pictures is made up, and its book covers were drawn for this page.
