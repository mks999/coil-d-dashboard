# Dashboard automation

**Consortium** combines PostEditMe project counts with separate sentence reports from the public progress sheet. **IIT Patna** combines its detailed PostEditMe view with a separate speech snapshot. **Bi weekly updates** reads the public summaries in `data/biweekly.json`. All three sections work from the generated `index.html` without a server.

## GitHub setup

Keep Pages set to **Deploy from a branch**, using `main` and `/ (root)`. Add `PEM_EMAIL` and `PEM_PASSWORD` as Actions repository secrets. The workflow needs permission to write contents and request Pages builds. It uses the built-in GitHub token.

Every hour at minute 17 UTC, or on a manual run, [the workflow](../.github/workflows/update-dashboard.yml) runs `refresh.mjs`. It reads the spreadsheet and PostEditMe independently, rebuilds the dashboard, commits changed data and requests a Pages build. A push to the automation or snapshot files rebuilds from saved data.

## Spreadsheet updates

The [COIL-D progress sheet](https://docs.google.com/spreadsheets/d/1WO5CF7Sp4IEceXYm4Gh61JpTOP5Gve2gPs-1Pwg9SPE/edit) is readable by link. No Google or Microsoft credentials are needed. Edit the existing tabs and retain their column headings. For a new reporting period, copy a previous table with its headings and update the title in column A, for example `Progress Dated 30th December 2026`. Keep the older periods in the sheet.

| Spreadsheet data | Dashboard destination |
|---|---|
| Parallel sentences | Targets, translation, validation, trends and institute reports |
| Annotated corpora | PoS and NER totals |
| ASR/TTS | Speech sentence counts and durations |
| Paragraphs and conversations | Latest translation and review figures for each pair |

Each tab refreshes even if the latest sentence report date stays the same. Missing or unreadable tabs keep their saved values. A notice identifies these tabs after a partial update. If all tabs fail, the saved sheet remains unchanged. An unsuccessful or rate-limited PostEditMe pull still allows spreadsheet changes to appear, with the prior PostEditMe dates intact. A failed sheet read also allows a successful PostEditMe update. If neither source can refresh, the dashboard stays as it was.

The date beside the progress sheet marks the last data change. The report selector changes sentence results only. The IIT Patna recording batch list is a separate Dhravani snapshot, and the meeting archive uses reviewed summaries.

## Consortium file counts

The first snapshot comes from the **All workspaces** CSV in PostEditMe Workspace Insights on 28 December 2026. Each file is counted once in post-edit, review 1, review 2, complete or unassigned. Empty projects count toward project totals. The institute filter applies to both sources. Choosing an older sheet report leaves the current PostEditMe figures unchanged.

The account needs access to every agent listed in `posteditme.mjs`. This list covers the 20 pairs in the progress sheet, six transcription workspaces and four other workspaces without a confirmed institute. New projects inside these workspaces appear on refresh. Review institute attribution and add any new workspace to that list before publishing it.

Only titles and five counts per project are saved in `data/history/posteditme.json`, grouped by workspace. The date tracks the last changed snapshot. The workflow commits this directory. If an additional workspace is inaccessible or returns incomplete data, the updater warns and keeps the previous complete Consortium snapshot. Rate limiting stops the pull. Keep the existing PostEditMe secrets and replace the workflow file when installing this update.

## Add a meeting

Add one object per meeting to [data/biweekly.json](../data/biweekly.json). Enter a public summary after reviewing the minutes. The build sorts entries newest first. For example, a minimal entry could look like this.

```json
{
  "date": "2026-12-02",
  "title": "Recording deadlines and new data sources",
  "source": "Biweekly minutes · 2 Dec 2026 · pp. 6–15",
  "points": ["Teams agreed to use dedicated recording devices."],
  "actions": [["All institutes", "Update the shared recording sheet.", "By 15 Dec"]]
}
```

Use a unique `YYYY-MM-DD` date and a source label. Each action has a responsible team, a task and timing. Use an empty string for unspecified timing or an empty array if there were no actions. Optional fields include `endDate` for multi-day events, `targets` for pairs of values and labels, `progress` for rows of institute, speech and annotation updates, and `note` for a qualification. Use empty strings for unreported figures.

Check the summary for private details **before committing**. The JSON itself is public. Keep original PDFs, Word documents, invitations, contact details and attendance lists outside this repository. GitHub cannot read the local minutes folder.

The initial archive uses consolidated minutes when files overlap. It includes the December 2024 workshop as one entry. It omits agendas without minutes and four dates without an online review (25 February, 6 May, 27 May and 26 August 2026). The July 2025 entry explains the conflicting dates. Follow-ups reflect what the meeting assigned, with no claim about later completion.

Run the following commands from the repository root with Node.js 24. No login or package installation is needed.

```
node --test automation/*.test.mjs
node automation/build-dashboard.mjs --snapshot
```

Open `index.html#biweekly` to review the latest meeting. Use `#biweekly/2026-12-16` to link to a specific date. Push the JSON and regenerated page together. If only the JSON, template, scripts or workflow change on `main`, the workflow also runs the snapshot build and commits any missing page changes. This path runs without PostEditMe or the sheet and preserves the stored dates and history.

## Files

| File | What it does |
|---|---|
| `biweekly.mjs` | Validates dates, public fields, row shapes and duplicate meetings before embedding the archive. |
| `biweekly.test.mjs` | Checks validation and runs the full page builder with a small synthetic PostEditMe pull in a temporary directory. |
| `pem-pull.js` | Shared by GitHub and Windows. It requests one project list per workspace, one task list per project and four people lists, plus any extra pages. Requests are sequential and stop on the first rate limit. |
| `posteditme.mjs` | Maps institutes, validates counts and saves changed project snapshots. |
| `posteditme.test.mjs` | Checks the saved mapping, simulates all project rows, and tests rate limits and snapshot recovery. |
| `pull.mjs` | Signs in and runs `pem-pull.js`. Exit code 2 = rate limited (the run is skipped quietly). |
| `build-dashboard.mjs` | Fills the template: data, "Data as of" time, trend labels, CSV name. Writes `data/history/YYYY-MM-DD.json` and `data/dashboard.json`. |
| `consortium.mjs` | Reads the sheet's parallel-data reports (46 so far), annotated corpora, ASR/TTS, paragraph and conversation tabs into `data/consortium.json`. Handles the sheet's changing layouts and free-text cells; summed domain lists are marked as estimates. Rewrites the file only when the sheet changed. Contact and vendor tabs are not read. |
| `index.template.html` | The dashboard page with placeholders (`{{AS_OF}}`, `{{PREV_LABEL}}`, …) and an `@@DATA@@` slot. **Change the design here, not in `index.html`**, which is overwritten every update. |
| `project-names.json` | Display names for projects (e.g. "Climate · Part 2"). New projects get a tidied PostEditMe name until you add one here. |

## Data

- `data/history/` keeps one IIT Patna snapshot per day and the latest Consortium file snapshot in `posteditme.json`. The trend uses only dated files.
  `2026-12-22.json` is the hand-made 22 Dec snapshot the automation started from.
- `data/dashboard.json` is the newest data on its own, at a stable address
  (`https://mks999.github.io/coil-d-dashboard/data/dashboard.json`) for an Apps Script or other tools.
- `data/consortium.json` is the parsed sheet, read by the Consortium section.
- These files are public, like the page itself, and include contributor names.

## Refresh live data locally

To update the spreadsheet and keep the existing PostEditMe snapshot, run the following from the repository root.

```
node automation/refresh.mjs --sheet-only
```

To refresh both sources, set `PEM_EMAIL` and `PEM_PASSWORD` in the process environment, then run the following.

```
node automation/refresh.mjs
```

The Speech recordings tab is static in the template; it does not come from PostEditMe.
