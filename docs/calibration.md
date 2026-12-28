# Calibration

## Purpose and Ownership

Calibration asks whether Worklog reduces the work of preparing a reviewed time log. Project Time is automatic evidence, not a billable-time measurement. Ice Fog Time is the independently recorded daily reference for new cohorts, not a training target or permission to submit the candidate. Keep historical Harvest snapshots in their original cohort; do not count them in the Ice Fog Time baseline.

[Issue #133](https://github.com/klondikemarlen/omp-worklog/issues/133) owns the baseline and acceptance criteria. Project Time owns collection defects; Worklog owns downstream grouping, mappings, and review output; the human reviewer owns reference confirmation and discrepancy classification.

## Private Daily Record

Keep the dossier outside the checkout, for example `~/.omp/worklog-calibration/`, with owner-only directories and files. Never commit raw evidence, references, mappings, client names, notes, credentials, or reports. Repository visibility is not a privacy boundary for these artifacts.

For each reviewed local business day:

1. Record or confirm the completed day in Ice Fog Time **before** inspecting that day's candidate. A reference copied from the candidate cannot measure independent agreement.
2. [Capture the confirmed Ice Fog Time day](#capture-the-ice-fog-time-reference) in the private dossier.
3. Freeze date-bounded `human_active` evidence and the deterministic Worklog candidate. Keep exact milliseconds, source IDs, content hashes, and the mapping/configuration hash. Do not mix `agent_turn_elapsed` into the candidate or rewrite overlapping intervals into presumed billable duration.
4. Record date, time zone, OMP/Project Time/Worklog versions, the active-window setting, and capture time. Revisions to a reference become a new record, not an overwrite of the frozen baseline.
5. Reconcile daily aggregates against a reviewer-confirmed Ice Fog Time project/task ID pair. Keep unmatched local projects visible and mark them not comparable until a real join exists. Do not use a saved Harvest mapping as an Ice Fog Time match. Normalize reference hours only at comparison time; retain candidate milliseconds unchanged.

A daily folder can retain `evidence.json`, `candidate.json`, `reference.json`, and `reconciliation.json`. These are private operating artifacts, not a new public evidence schema. Do not backfill missing independent days as if their candidates had been frozen at day close.

## Capture the Ice Fog Time Reference

If you have not already prepared a private cohort, create one with owner-only permissions:

```sh
mkdir -p -m 700 ~/.omp/worklog-calibration
mkdir -m 700 ~/.omp/worklog-calibration/ice-fog-baseline
```

Create a personal API key on your Ice Fog Time Profile page and make it available to the local shell as `IFA_TIME_KEY`; do not paste it into a command line, chat, or repository file. Ice Fog Time's personal key permits writes to the owner's entries, but this command only makes one GET to the personal time-entry endpoint and does not follow redirects.

With Node.js 22.13 or later, run the installed OMP package's reference command after independent confirmation. Replace the sample date and cohort name:

```sh
node ~/.omp/plugins/node_modules/omp-worklog/bin/omp-worklog-ifa-reference \
  2026-12-28 --cohort ice-fog-baseline --confirmed-independent
```

The command saves `reference.json` under the date's folder only after the API returns the complete requested day. It preserves entry, project and task IDs, the recorded date, and hours. It omits notes, identity, and billing fields, ignores zero-hour placeholders, and rejects a running timer, an incomplete response, or a day without positive-duration entries. Existing snapshots are not replaced. The command reports only the count and relative location; it does not read Project Time, generate a candidate, or submit anything.

## Review and Controlled Change

Freeze ten business days without tuning settings, mappings, prompts, or durations. Review the first five days for data-quality gaps without changing the baseline policy. Missing days remain missing; elapsed calendar time does not establish a complete cohort.

For each nonzero difference, assign one discrepancy class: `collection_gap`, `intentional_non_desk_time`, `concurrency_or_overlap`, `project_or_task_review`, `rounding_or_date_boundary`, `reference_correction`, or `unknown`. Daily durations cannot establish interval-level agreement.

The weekly private report presents day/destination candidate and reference durations, signed and absolute deltas, match state, and discrepancy class. Include cohort totals, median absolute daily delta, unmatched-reference and unmatched-candidate durations, and discrepancy counts. Keep not-comparable rows explicit rather than silently treating them as zero-error matches. Set a usefulness target after observing the baseline distribution.

Select one dominant actionable discrepancy and change one owning surface. Evaluate a separate five-business-day holdout; retain the change only if that mismatch improves without a material regression in another slice. A repository bug fix can be verified independently, but it is not evidence of calibration improvement without the holdout.

## Configuration and Backup

The host persists user plugin settings in `~/.omp/plugins/omp-plugins.lock.json` and project settings in `.omp/plugin-overrides.json`. These files may contain private values: keep backups outside Git and protect them like the originals. The calibration dossier needs its own private backup; backing up repository documentation does not preserve the baseline.

The extension resolves persisted user mappings and project overrides through the supported host CLI at initialization. A saved value alone does not prove that a draft used it: verify the destination in a fresh installed-plugin run before starting a mapped cohort. Changes to configuration or artifact versions must remain visible in cohort metadata; activating a previously pending mapping is a cohort change, not a retrospective correction to frozen evidence.
