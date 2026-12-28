# OMP Worklog

OMP Worklog is a Project Time-driven Ruby CLI and OMP plugin for reviewed personal work logs. It reports human/AI observations separately, prepares independent concurrent-project candidates, and files a reviewed daily batch to Harvest after explicit approval. Time-off and ordinary-work commands remain available.

## Documentation

The repository-local [knowledge base](docs/README.md) defines the product direction, domain, architecture, decisions, and QA boundaries. It distinguishes the provider-neutral work-log direction from the current Harvest-specific adapters.

## Credentials

1. Open [Harvest ID Developers](https://id.getharvest.com/developers) and create a Personal Access Token for this local tool.
2. Harvest displays the token and the available Harvest account IDs once. Copy the account ID for the account to track time in.
3. Fill the ignored `.envrc` in this repository:

   ```bash
   export HARVEST_ACCESS_TOKEN="your-personal-access-token"
   export HARVEST_ACCOUNT_ID="your-harvest-account-id"
   ```

4. Run `direnv allow` if you use direnv; otherwise run `source .envrc` in the shell that starts OMP or the CLI.

Personal Access Tokens are the intended Harvest authentication method for personal scripts. Revoke and replace a token from Harvest ID if it is exposed. [Harvest authentication documentation](https://help.getharvest.com/api-v2/authentication-api/authentication/authentication/).

## CLI

```text
omp-worklog time-off FROM TO --project NAME --task NAME [options]
omp-worklog time-off FROM TO --project-id ID --task-id ID [options]
omp-worklog work-entry DATE --project NAME --task NAME --hours HOURS --notes NOTES [options]
omp-worklog work-entry DATE --project-id ID --task-id ID --hours HOURS --notes NOTES [options]
```

### Time off

The `time-off` command creates one 7-hour entry for each Yukon business day in an inclusive range. It skips weekends and observed Yukon holidays by default.

```bash
omp-worklog time-off 2026-08-17 2026-08-28 \
  --project 'Time Off - Marlen' \
  --task 'Vacation / PTO' \
  --notes 'regular time off' \
  --dry-run
```

The default holiday region is `ca_yt`. Add `--holiday-region REGION` or set `HARVEST_HOLIDAY_REGIONS` to include other [Holidays](https://github.com/holidays/holidays) regions. `business_time` calculates business days and `holidays` supplies observed statutory holidays.

A time-off block never creates weekend entries. When names are supplied, it resolves them from your active personal Harvest assignments, so a Project Manager role is not required.

The `omp_worklog_record_time_off` OMP tool accepts the same name pair or ID pair. Its optional `holidayRegions` array adds per-call regions to the configured defaults.

### Reviewed ordinary work

The `work-entry` command checks for existing or locked entries for its project, task, and date before creating a new duration entry. Use `--dry-run` to complete that preflight without a write.

### Live thread time

With OMP Project Time 9.7.0 or newer installed, Worklog shows separate Dev and Agent counters. Each shows today’s hours and the retained total for this thread and project. **Dev** measures prompt-active time; **Agent** measures agent-run elapsed time. Values use at most one decimal place and show positive durations below the rounding threshold as `<0.1h`.

Worklog receives versioned live snapshots from Project Time through OMP's extension event bus. It does not run a second activity clock or alter the evidence ledger. Project Time hides its standalone status while Worklog owns presentation, and keeps its standalone display when Worklog is absent. Missing or incompatible daily evidence shows unavailable counters, never lifetime hours relabelled as today. Developer and agent observations remain separate, not a combined total, desk-time certification, cost estimate, or billing approval.

The scope is this thread's current project, not all threads or today's entire project total. Use `/worklog stats today --project PROJECT` for daily evidence and `/worklog review` for reviewed records. Restart OMP after installing both releases; an already-running process keeps its startup-loaded extensions.

The time line is enabled by default. To hide it, run `omp plugin config set omp-worklog showTimeStatus false` and restart OMP. Set it to `true` and restart to restore the display. Hiding the line does not stop evidence collection, disable Worklog commands, or bring back Project Time's standalone line while Worklog is loaded.

### Project Time timesheets

`/worklog timesheet DATE` reads local `human_active` Project Time evidence and shows deterministic, review-only totals. It never calls a model or Harvest. Use `--project PROJECT` to filter by exact local project name:

```text
/worklog timesheet yesterday
/worklog timesheet yesterday --project wrap
/worklog timesheet yesterday --project wrap --summary
```

Each total shows the date, local project, duration, and configured Harvest destination or `Review destination`. The compact view displays at most 22 lines; use `omp_worklog_preview_project_time_drafts` to inspect omitted totals and underlying evidence.

Add `--summary` only when you want draft prose. It sends selected evidence, including relevant activity narratives, to the active OMP model and may spend its quota. Worklog does not choose a fallback model; the provider SDK may retry the selected model. If the summary is unavailable, the totals still appear unchanged. Generated bullets and the suggested Harvest note are marked for review; they do not change totals or submit anything.

Run `/worklog usage` or use `omp_worklog_report_summary_usage` to see summary attempts by provider and model, with input, output, cache-read, and cache-write tokens. The report includes each explicit request and discarded retry attempts surfaced by the SDK with usage. Missing counts are unknown, not zero. This is not a billing receipt: it cannot account for retries hidden by the provider or transport. The report is local and never calls a model. The private JSON Lines journal at `~/.omp/worklog/timesheet-summary-usage.jsonl` stores only route identifiers, outcomes, and token counts (`null` means unknown), not prompts, replies, evidence paths, or credentials.

Type `/worklog ` to discover commands. Date aliases complete contextually. After `--project`, timesheet completion lists human-active projects; review, stats, and plan also include agent-only projects.

### Daily Human and AI Reports and Reviewed Batches

At the end of a workday, run `/worklog review`. Choose a project and select **Edit entry** to change its duration, destination, factual note, and any adjustment reason in one form. A duration above the automatic candidate requires a reason. Choose **Mark reviewed** or **Exclude entry** separately. When all retained entries are ready, choose **Submit to Harvest** and confirm the displayed snapshot. Use `/worklog review yesterday` for another day.

**Save and close** preserves your private draft, including correction reasons, for the next run. **Refresh evidence** rebuilds the snapshot after confirmation, clears corrections and review state, and retains the prior draft privately. Review does not submit anything until you approve the final confirmation. Daily review requires OMP 18.18.3 or later on a host with native form dialogs, such as the terminal UI. Other hosts can use the [private file-based review flow](/docs/billing.md#prepare-and-review-a-daily-batch).

```text
/worklog stats 2026-10-05 2026-10-18
/worklog stats today --until 12:00
/worklog plan yesterday
/worklog submit "PATH-PRINTED-BY-PLAN" --dry-run
/worklog submit "PATH-PRINTED-BY-PLAN"
```

Different projects retain independent candidate durations; overlapping human/agent evidence within one project is counted once. Only same-session gaps within the five-minute response grace may be inferred, and historical progress/blocker state still needs review. Plans are private, unapproved JSON files with required factual notes and reviewer-adjusted durations. The interactive submit asks for one explicit approval, preflights every record, and then files the batch with duplicate and uncertain-outcome protection.

See [reviewed concurrent worklogs](/docs/billing.md) for the policy, review fields, CLI/tool interfaces, private backups, and recovery. Headless callers can use `omp-worklog work-entry-batch [--dry-run]` with a reviewed JSON document on stdin; actual writes require `approved: true`.

## OMP settings

Worklog resolves persisted user settings and project overrides through the supported `omp plugin config list omp-worklog --json` command at initialization, using the OMP project cwd. Project values override user values; explicit factory options override both for programmatic callers and tests. Resolution runs once before commands and tools register; restart or reload the extension after changing settings. A resolution failure reports a diagnostic instead of silently using the wrong destination.

- `showTimeStatus`: whether the time status is visible; defaults to `true`. Set `false` to hide it without stopping collection.
- `defaultHours`: hours per business day when a time-off tool call omits `hours`; defaults to `7`.
- `holidayRegions`: comma-separated Holidays regions; defaults to `ca_yt`.
- `command`: direct path to the `omp-worklog` executable.
- `projectTimeLogPath`: optional path to Project Time v1 evidence; defaults to `~/.omp/project-time/time-log.sqlite`. A legacy versioned JSON snapshot is also supported.
- `projectTimeMappings`: optional JSON mapping of exact local projects to Harvest project/task names; defaults to `{}`.
- `responseGraceMinutes`: same-session response-gap inference for review candidates; defaults to `5`, with `0` disabling gap inference. This does not certify progress or authorize billing.

The host stores user plugin settings in `~/.omp/plugins/omp-plugins.lock.json` and project overrides in `.omp/plugin-overrides.json`. Back up private configuration outside Git before uninstalling/reinstalling a plugin. Worklog deliberately does not parse these files itself or bypass project precedence.

## OMP Project Time integration

Configure `projectTimeMappings` with the recorded OMP Project Time project name as the key:

```json
{
  "Harvest API": { "project": "Internal", "task": "Development" }
}
```

OMP Worklog reads Project Time's persisted `omp-project-time/evidence` v1 entries. An absent, unsupported, or malformed ledger produces a no-write diagnostic; run a current Project Time session to create the SQLite ledger before retrying.

`omp_worklog_preview_project_time_drafts` produces deterministic, copyable Date/Project/Task/Duration blocks from all local `human_active` evidence in an inclusive date range. Mapped evidence uses its configured Harvest destination; unmapped, ambiguous, and unassigned evidence remains an explicit local-project draft. It preserves source entry IDs, intervals, source kind, repository identity, narratives, work items, and task-attribution provenance. Generated narratives are review evidence, never task identity or a factual Harvest note. The tool reads the local log only; it never calls or mutates Harvest.

Drafts count overlapping evidence once per local project and date. Different projects retain independent durations even if mapped to the same destination. When mapped evidence overlaps evidence that still needs a destination, those minutes stay in review. Raw intervals remain available separately; displayed draft durations retain exact milliseconds even when rounded decimal `hours` are zero. Both range endpoints must be real calendar dates.

For independent comparison with manually recorded Ice Fog Time entries, follow the [private calibration workflow](/docs/calibration.md). Reference capture is read-only in Ice Fog Time and separate from Harvest submission. Do not tune from incomplete baselines or commit personal evidence.

### Activity transforms

`omp_worklog_preview_project_time_transforms` emits deterministic JSON for local raw intervals. It accepts an inclusive date range and optional exact `repositoryId`, `project`, and `sourceKind` filters; each matching interval is split by local date and grouped by activity, with missing labels reported as `unlabelled`. It defaults to `human_active` and returns the effective top-level `sourceKind`; selecting `agent_turn_elapsed` requires an explicit source-kind request. Set `applyMappings` to create configured Harvest destinations or review-required local destinations for every included group. The output reports groups and draft entries; it never writes Harvest.

### Evidence gap review

```text
/worklog gaps 2026-10-18T09:00 2026-10-18T10:00 --project "Demo Project"
/worklog gaps 2026-10-18T09:00 2026-10-18T10:00 --project "Demo Project" --labels
```

Compare a supplied time range with an exact local project's human-active evidence. Each moment counts once: selected-project coverage takes precedence, followed by human-active evidence from other projects or with no assigned label, then unobserved time. `--labels` shows which projects were active on each span, including overlaps with the selected project. Agent elapsed and inferred response gaps are excluded. Unobserved time does not establish inactivity, a break, or a billable adjustment.

Enter `YYYY-MM-DDTHH:MM` in local time or append a UTC offset (such as `-07:00`) or `Z`. For a repeated clock time when daylight saving ends, specify the offset to select the occurrence (otherwise the earlier one is used). The report displays local boundaries with offsets and elapsed durations. It opens in a local terminal view instead of sending report text to the conversation or a model.

From a shell, run the same diagnostic through the installed OMP package (Node.js 22.13 or later):

```sh
node ~/.omp/plugins/node_modules/omp-worklog/bin/omp-worklog-gaps \
  2026-10-18T09:00 2026-10-18T10:00 --project "Demo Project" --labels
```

The shell command reads the default Project Time ledger, or `--evidence PATH` at the end selects a specific local SQLite ledger or v1 JSON snapshot. The OMP command uses Worklog's configured evidence path. Neither command changes evidence, drafts, or Harvest. Keep outputs from real project data private.

## Migration from Harvest Worklog

Version `0.14.0` is a clean identity cutover. Uninstall the retired `harvest-worklog` gem and OMP plugin, then install `omp-worklog`; replace former `harvest-worklog` CLI and `/harvest-worklog` command invocations with `omp-worklog` and `/omp-worklog`. The retired package, executable, command, tools, module, and settings aliases are not retained.

Version `0.14.3` renames the OMP slash command from `/omp-worklog` to `/worklog`; the `omp-worklog` package identity and CLI executable are unchanged.

## Changes in 0.24.1

- Stop double-counting overlap within a local project in timesheet totals and draft previews.

## Changes in 0.24.0

- Use `omp-worklog-ice-fog-time-reference` and `ICE_FOG_TIME_API_KEY` for Ice Fog Time calibration. These replace the abbreviated command and environment variable.

## Changes in 0.23.0

- Capture a day's independently recorded Ice Fog Time entries as a private calibration reference, without changing those entries or submitting a Worklog draft.

## Changes in 0.22.0

- Explain gaps in one project's local human-active evidence without double-counting concurrent projects or treating unobserved time as inactivity.

## Changes in 0.21.0

- Edit each daily worklog entry in one native form. Form saves remain private and separate from review and final Harvest approval.

## Changes in 0.19.1

- Make the time line enabled by default and disableable through Worklog's `showTimeStatus` setting.
- Keep collection and commands available while hidden, without restoring the collector's old status line.

## Changes in 0.19.0

- Prioritize today's decimal developer/agent hours and retained totals in the compact status.
- Move project/activity context to the end, removing plugin identity, thread labels, seconds, and running/paused markers.
- Use local-calendar daily evidence, including midnight rollover, without broadening current-thread/project scope.

## Changes in 0.18.0

- Show normal-contrast current-thread/project developer and agent time in one Worklog status line.
- Consume Project Time's live observation contract without duplicating clocks or mixing the two evidence sources.
- Clear stale counters across session changes and show unavailable evidence explicitly.

## Changes in 0.17.0

- Allow explicitly reviewed duration increases with a required private adjustment reason, without changing the automatic candidate or source evidence.
- Preserve corrections across save/resume and show candidate, reviewed duration, and rationale in the final approval.
- Keep native review, saved-batch validation, and Ruby filing consistent while retaining duplicate and uncertain-outcome protections.

## Changes in 0.16.1

- Keep the time-off tool's numeric schema compatible with Codex requests.
- Continue requiring positive finite hours while accepting small fractional durations.

## Changes in 0.16.0

- Review and submit today's worklog inside OMP with `/worklog review [DATE]`.
- Edit or exclude entries through native dialogs, save/resume private daily drafts, and refresh evidence without losing prior edits.
- Display readable filing outcomes while retaining the existing batch approval and recovery protections.

## Changes in 0.15.0

- Add daily/project human-active and AI elapsed reports with a final-day cutoff.
- Prepare private concurrent-project review batches with within-project deduplication and five-minute same-session response grace.
- File explicitly approved batches with user-scoped preflight, stable identities, private receipts, and safe partial/uncertain-result handling.

## Changes in 0.14.6

- Activate persisted settings through the supported host CLI before registering commands, completion, and tools.
- Honor project override precedence and retain explicit factory-option overrides without parsing host configuration files.

## Changes in 0.14.5

- Preserve saved user settings across the required clean plugin reinstall, without copying project overrides or manifest defaults into user configuration.
- Retain an owner-only recovery snapshot and report its path; abort before uninstalling when settings cannot be exported.

## Changes in 0.14.4

- Preserve short positive durations in mapped and review-required drafts.
- Refresh project-name completion when SQLite commits evidence through its write-ahead log.
- Reject impossible calendar dates in transform ranges.
- Document configuration activation limits, runtime ownership, and private calibration.

## Lint changed files

Run `npm ci --include=dev` and `bundle install` in the checkout that will run lint. An issue worktree's dependencies are not available to the primary checkout or a recovered Verifier checkout. Finish required lint before retiring the worktree; if lint runs elsewhere later, install the locked dependencies there first.

If `verifier:project-lint` reports that Oxlint is unavailable, rerun `npm ci --include=dev` in that checkout, then retry the same check with the original change scope. Verifier discovers and runs installed tools; it does not install them.

To run lint directly, pass the changed files to the matching non-fixing checker:

```sh
npm exec -- oxlint test/live-status.test.js
bundle exec rubocop lib/omp_worklog/version.rb
```

## Release

Before merging a release PR, self-review its complete diff, address every actionable review comment, and rerun focused QA after fixups. Record the review and QA evidence on the PR. Then merge to `main`, build and publish the Ruby gem, install the released OMP plugin from GitHub, and verify it:

```bash
npm run test:ruby
npm run test:omp
bin/omp-worklog --help
VERSION="$(ruby -Ilib -romp_worklog/version -e 'puts OmpWorklog::VERSION')"
gem build omp-worklog.gemspec
gem push "omp-worklog-${VERSION}.gem"
gem uninstall omp-worklog --all --executables --ignore-dependencies
gem install --clear-sources --source https://rubygems.org omp-worklog --version "$VERSION" --no-document
npm run release
npm run verify:release
omp-worklog --help
```

`npm run release` owns the plugin uninstall/force-install mutation, including removal of the retired plugin when present. `npm run verify:release` never changes the installation: it checks the installed package version, resolved Git revision, and plugin path, then runs the installed JavaScript test suite. It exits after verification; tests alone do not exercise a fresh OMP host.

The release wrapper exports explicit user settings through OMP's configuration CLI from an isolated temporary directory before uninstalling. It saves `settings.json` in an owner-only recovery directory, prints that path without values, restores settings through the CLI, and verifies equality after installation. Project overrides remain project-scoped; unset defaults stay unset. Keep the reported backup until the release is confirmed. If installation or restoration fails, recover from that private snapshot after resolving the reported phase; do not paste its contents into an issue.

After installation, start a new OMP process and exercise `/worklog` completion and a timesheet against synthetic local evidence. Verify that a newly committed SQLite project appears without restarting that process. Existing sessions retain startup-loaded extension code and cannot prove the released artifact. Verify a persisted user mapping and then a different project override; an explicit factory-option smoke alone does not prove saved configuration activation.
