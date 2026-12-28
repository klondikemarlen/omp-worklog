import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { ompWorklogArgumentCompletions, parseOmpWorklogArguments } from "../index.js"

const bin = fileURLToPath(new URL("../bin/omp-worklog-gaps", import.meta.url))
const FROM = "2026-10-18T09:00"
const TO = "2026-10-18T10:00"
const start = Date.parse(`${FROM}Z`)
const minute = 60_000

function interval(project, fromMinute, toMinute, sourceKind = "human_active") {
  return {
    project,
    startAtMs: start + fromMinute * minute,
    endAtMs: start + toMinute * minute,
    sourceKind,
    narrative: { text: "Private fixture narrative" },
  }
}

function fixture(t, entries) {
  const directory = mkdtempSync(join(tmpdir(), "worklog-gap-test-"))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = join(directory, "evidence.json")
  writeFileSync(file, JSON.stringify({ format: "omp-project-time/evidence", version: 1, entries }))
  return file
}

function runGapReport(file, { from = FROM, to = TO, labels = false, timezone = "UTC" } = {}) {
  const args = [bin, from, to, "--project", "A"]
  if (labels) args.push("--labels")
  args.push("--evidence", file)
  return spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, TZ: timezone } })
}

test("when concurrent human windows overlap, the report partitions wall time once and leaves agent-only time unobserved", t => {
  // Arrange
  const file = fixture(t, [
    interval("C", 30, 50), interval("A", -6, 20), interval("B", 10, 40),
    interval("A", 12, 18), interval("Agent", 50, 60, "agent_turn_elapsed"), interval("Before", -10, 0),
  ])

  // Act
  const result = runGapReport(file)

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, [
    "Project Time evidence gaps",
    'Project: "A"',
    "Selected project: 0:20:00",
    "Human-active outside selected project: 0:30:00",
    "Unobserved: 0:10:00",
    "Agent elapsed excluded. Unobserved does not mean inactive.",
    "",
    "Selected project · 0:20:00",
    "  2026-10-18T09:00:00+00:00 → 2026-10-18T09:20:00+00:00",
    "Human-active outside selected project · 0:30:00",
    "  2026-10-18T09:20:00+00:00 → 2026-10-18T09:50:00+00:00",
    "Unobserved · 0:10:00",
    "  2026-10-18T09:50:00+00:00 → 2026-10-18T10:00:00+00:00",
    "",
  ].join("\n"))
})

test("when project labels are requested, selected and other-only spans show the active labels without revealing narratives", t => {
  // Arrange
  const file = fixture(t, [interval("A", 0, 20), interval("B", 10, 40), interval("C", 30, 61), interval("C", 40, 55)])

  // Act
  const result = runGapReport(file, { labels: true })

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout, /Private fixture narrative/)
  assert.deepEqual(result.stdout.match(/^  Projects: .*$/gm), [
    '  Projects: "A"', '  Projects: "A", "B"', '  Projects: "B"', '  Projects: "B", "C"', '  Projects: "C"',
  ])
  assert.match(result.stdout, /Human-active outside selected project: 0:40:00/)
  assert.match(result.stdout, /09:40:00\+00:00 → 2026-10-18T10:00:00\+00:00/)
})

test("when human-active evidence has no project label, it does not become inactivity or an invented project", t => {
  // Arrange
  const file = fixture(t, [interval(null, 55, 60)])

  // Act
  const result = runGapReport(file, { labels: true })

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Human-active outside selected project: 0:05:00/)
  assert.match(result.stdout, /Unobserved: 0:55:00/)
  assert.match(result.stdout, /Projects: \(unassigned\)/)
})

test("when a range crosses midnight, a one-millisecond observation remains visible", t => {
  // Arrange
  const beforeMidnight = Date.parse("2026-10-17T23:59:59.999Z")
  const file = fixture(t, [{ project: "A", sourceKind: "human_active", startAtMs: beforeMidnight, endAtMs: beforeMidnight + 1 }])

  // Act
  const result = runGapReport(file, { from: "2026-10-17T23:59", to: "2026-10-18T00:01" })

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Selected project: 0:00:00\.001/)
  assert.match(result.stdout, /Unobserved: 0:01:59\.999/)
  assert.match(result.stdout, /2026-10-17T23:59:59\.999\+00:00 → 2026-10-18T00:00:00\+00:00/)
})

test("when explicit offsets distinguish a repeated local clock time, elapsed duration and both offsets are preserved", t => {
  // Arrange
  const file = fixture(t, [])

  // Act
  const result = runGapReport(file, {
    from: "2026-11-01T01:15-07:00", to: "2026-11-01T01:15-08:00", timezone: "America/Vancouver",
  })

  // Assert
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Unobserved: 1:00:00/)
  assert.match(result.stdout, /2026-11-01T01:15:00-07:00 → 2026-11-01T01:15:00-08:00/)
})

for (const [condition, from, to, expected] of [
  ["a nonexistent calendar date", "2026-02-30T09:00", TO, /FROM must be a real calendar date/],
  ["a nonexistent local time", "2026-03-08T02:15", TO, /FROM does not exist in local time/],
  ["reversed endpoints", TO, FROM, /TO must be later than FROM/],
]) {
  test(`when the range has ${condition}, the diagnostic fails instead of returning a report`, t => {
    // Arrange
    const file = fixture(t, [])

    // Act
    const result = runGapReport(file, { from, to, timezone: "America/Vancouver" })

    // Assert
    assert.equal(result.status, 1)
    assert.equal(result.stdout, "")
    assert.match(result.stderr, expected)
  })
}

test("when the evidence file is missing, no range is reported as unobserved", t => {
  // Arrange
  const file = `${fixture(t, [])}.missing`

  // Act
  const result = runGapReport(file)

  // Assert
  assert.equal(result.status, 1)
  assert.equal(result.stdout, "")
  assert.match(result.stderr, /Could not read Project Time evidence/)
  assert.ok(!result.stderr.includes(file))
})

test("when a gap project completion is chosen, it preserves the exact name and accepts the labels option", () => {
  // Arrange
  const prefix = `gaps ${FROM} ${TO} --project Acme`
  const projects = ["Acme Pilot", "Other"]

  // Act
  const [completion] = ompWorklogArgumentCompletions(prefix, projects)
  const parsed = parseOmpWorklogArguments(`${completion.value} --labels`)

  // Assert
  assert.deepEqual(parsed, { gapArgs: { from: FROM, to: TO, project: "Acme Pilot", showLabels: true } })
})
