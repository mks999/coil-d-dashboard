# coil-d-dashboard

The [COIL-D dashboard](https://mks999.github.io/coil-d-dashboard/) has three sections.

- **Consortium** shows 20 language pairs across six institutes from the consortium progress sheet.
- **IIT Patna** shows PostEditMe translation and annotation for Bangla, Maithili, Santali and Odia, plus a separate speech recording snapshot.
- **[Bi weekly updates](https://mks999.github.io/coil-d-dashboard/#biweekly)** collects meeting highlights, decisions and action items. Search by keyword or year, link to a meeting, print the selected update or download its actions as CSV.

The hourly workflow checks PostEditMe and the progress sheet. For new meetings, add a reviewed entry to [data/biweekly.json](data/biweekly.json). Pushing it to `main` rebuilds the page using saved snapshots. The original minutes and attendance files stay outside the public repository.

Edit the design in `automation/index.template.html`. To preview locally with Node.js, run `node automation/build-dashboard.mjs --snapshot` and open `index.html`. See the [automation guide](automation/README.md) for setup and the meeting format.
