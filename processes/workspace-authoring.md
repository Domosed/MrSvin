# Authoring a Workspace card

1. Read the current registry and reuse the relevant project or task card.
2. Create a dated folder only for a new independent task. Keep sources and
   output media local to that task or its project folder.
3. Write the result in English by default. Use stable tab names and relative
   paths. Keep one main project pinned when it is the user's working hub.
   For directly editable galleries or research, follow
   [the editable card format](../docs/editable-cards.md). Store content in a
   `.card.json` file and register `viewer: "card"`. Preserve stable entry IDs and
   validate before saving. Keep custom HTML when a task needs its own layout.
4. Add the shared report CSS and script; use `data-mak-report="document"`.
   Markdown requires no HTML wrapper and opens in the formatted document view.
5. Make every image clickable and downloadable. Videos need native controls.
   Keep source links near claims and label historical model runs as historical.
6. Update the registry's `updated` date after meaningful changes. Preserve the
   original `created` date. Do not mark personal work `sample: true`.
7. Open every changed tab at wide and narrow widths, test links and media,
   then report the outcome. A built installer is not an installed update.

## Markdown as a page

Write a UTF-8 Markdown file of up to 2 MB in the card folder. Use a heading,
relative image paths, fenced code with a language, tables, checklists and
optional `> [!NOTE]` callouts. Avoid raw HTML. A regular step such as
`{"name":"Plan","path":"plan.md"}` uses the Markdown reader automatically.
Omit `viewer`.

Run these commands from the repository root after writing the files. Replace
the example values with the actual date, card and page names.

```sh
node scripts/workspace-markdown.mjs --id example --file workspace/2026-01-15_example/plan.md --name "Plan" --title "Project plan" --description "Goals and milestones" --category dev
node scripts/workspace-markdown.mjs --id example --file workspace/2026-01-15_example/notes.md --name "Notes"
```

The first command creates a standalone card. The second adds a tab to the
same card. Rerun with the same ID, path and tab name after edits to refresh
`updated` without duplicating tabs. Check the returned zero-based step in
Workspace at `#/<id>/<step>`. Link the file in the chat reply as well.

## HTML reports

New HTML reports can begin with:

```html
<!doctype html>
<html lang="en" data-mak-report="document">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Project report</title>
  <link rel="stylesheet" href="../_shared/report.css">
  <link rel="stylesheet" href="../_shared/examples.css">
  <script defer src="../_shared/report.js"></script>
</head>
<body><main class="container"><h1>Project report</h1></main></body>
</html>
```

The relative paths above assume a folder immediately inside `workspace/`.
Adjust them for nested reports. All sample pages follow the same shared style.
