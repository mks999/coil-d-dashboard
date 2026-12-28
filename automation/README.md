# Dashboard automation

**Consortium** reads the public progress sheet. **IIT Patna** combines PostEditMe with a separate speech snapshot. **Bi weekly updates** reads the public summaries in `data/biweekly.json`. All three sections work from the generated `index.html` without a server.

## GitHub setup

Keep Pages set to **Deploy from a branch**, using `main` and `/ (root)`. Add `PEM_EMAIL` and `PEM_PASSWORD` as Actions repository secrets. The workflow needs permission to write contents and request Pages builds. It uses the built-in GitHub token.

Each hour or on a manual run, [the workflow](../.github/workflows/update-dashboard.yml) performs these steps.

1. signs in to PostEditMe with the dashboard account (repository secrets `PEM_EMAIL`, `PEM_PASSWORD`)
2. pulls Bangla, Maithili, Santali and Odia with `pem-pull.js`
3. reads the public CSV export of COIL-D_Overall_Project_Status with `consortium.mjs` and keeps the last good sheet if the export fails
4. rebuilds `index.html` from `index.template.html` with `build-dashboard.mjs`
5. commits changed data and requests a [Pages build](https://docs.github.com/en/rest/pages/pages#request-a-github-pages-build) after the bot pushes. GitHub [does not start a branch build automatically for bot commits](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site#troubleshooting-publishing-from-a-branch).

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
node --test automation/biweekly.test.mjs
node automation/build-dashboard.mjs --snapshot
```

Open `index.html#biweekly` to review the latest meeting. Use `#biweekly/2026-12-16` to link to a specific date. Push the JSON and regenerated page together. If only the JSON, template, scripts or workflow change on `main`, the workflow also runs the snapshot build and commits any missing page changes. This path runs without PostEditMe or the sheet and preserves the stored dates and history.

## Files

| File | What it does |
|---|---|
| `biweekly.mjs` | Validates dates, public fields, row shapes and duplicate meetings before embedding the archive. |
| `biweekly.test.mjs` | Checks validation and runs the full page builder with a small synthetic PostEditMe pull in a temporary directory. |
| `pem-pull.js` | The one pull routine (also used by the local Windows updater). About 47 requests per run; only 4 count toward PostEditMe's limit of 120 per 15 minutes. Stops at the first "too many requests" and never retries into the limit. |
| `pull.mjs` | Signs in and runs `pem-pull.js`. Exit code 2 = rate limited (the run is skipped quietly). |
| `build-dashboard.mjs` | Fills the template: data, "Data as of" time, trend labels, CSV name. Writes `data/history/YYYY-MM-DD.json` and `data/dashboard.json`. |
| `consortium.mjs` | Reads the sheet's parallel-data reports (46 so far), annotated corpora, ASR/TTS, paragraph and conversation tabs into `data/consortium.json`. Handles the sheet's changing layouts and free-text cells; summed domain lists are marked as estimates. Rewrites the file only when the sheet changed. Contact and vendor tabs are not read. |
| `index.template.html` | The dashboard page with placeholders (`{{AS_OF}}`, `{{PREV_LABEL}}`, …) and an `@@DATA@@` slot. **Change the design here, not in `index.html`**, which is overwritten every update. |
| `project-names.json` | Display names for projects (e.g. "Climate · Part 2"). New projects get a tidied PostEditMe name until you add one here. |

## Data

- `data/history/` keeps one snapshot per day; the trend compares today with the latest earlier day.
  `2026-12-22.json` is the hand-made 22 Dec snapshot the automation started from.
- `data/dashboard.json` is the newest data on its own, at a stable address
  (`https://mks999.github.io/coil-d-dashboard/data/dashboard.json`) for an Apps Script or other tools.
- `data/consortium.json` is the parsed sheet, read by the Consortium section.
- These files are public, like the page itself, and include contributor names.

## Refresh live data locally (Bash)

```
PEM_EMAIL=... PEM_PASSWORD=... node automation/pull.mjs pull.json
node automation/consortium.mjs data/consortium.json
TZ=Asia/Kolkata node automation/build-dashboard.mjs pull.json automation/index.template.html data/history index.html data/dashboard.json data/consortium.json
```

The Speech recordings tab is static in the template; it does not come from PostEditMe.
