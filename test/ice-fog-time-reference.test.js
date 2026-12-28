import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const command = fileURLToPath(new URL("../bin/omp-worklog-ice-fog-time-reference", import.meta.url))
const date = "2024-02-29"
const cohort = "ice-fog-baseline"
const entry = { id: 1, spentDate: date, projectId: 23, taskId: 45, hours: 0.125 }
const stoppedEntry = { ...entry, timerStartedAt: null, notes: "Private notes", userId: 12, billableRate: 99 }

function dossier(t) {
  const home = mkdtempSync(join(tmpdir(), "worklog-reference-"))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const directory = join(home, ".omp", "worklog-calibration", cohort)
  mkdirSync(join(home, ".omp"))
  mkdirSync(join(directory, ".."), { mode: 0o700 })
  mkdirSync(directory, { mode: 0o700 })
  const dayDirectory = join(directory, date)
  return { home, directory, dayDirectory, referencePath: join(dayDirectory, "reference.json") }
}

function runCapture(home, { args = [date, "--cohort", cohort, "--confirmed-independent"], key = "fixture-key", response } = {}) {
  const fixture = `
    import assert from "node:assert/strict";
    let requested = false;
    globalThis.fetch = (url, options) => {
      assert.equal(requested, false, "Expected exactly one request");
      requested = true;
      assert.equal(url.href, ${JSON.stringify(`https://time.icefoganalytics.com/api/v1/time-entries?from=${date}&to=${date}`)});
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "Bearer fixture-key");
      const fixture = ${JSON.stringify(response) ?? "undefined"};
      if (!fixture) throw new Error("Unexpected request");
      return new Response(fixture.body, { status: fixture.status, headers: fixture.headers });
    };
  `
  return spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(fixture)}`, command, ...args], {
    env: { HOME: home, ICE_FOG_TIME_API_KEY: key },
    encoding: "utf8",
  })
}

function responseWithEntries(timeEntries, overrides = {}) {
  return { body: JSON.stringify({ from: date, to: date, timeEntries, ...overrides }) }
}

test("when an independently confirmed day is returned, the snapshot keeps only positive durations and reconciliation fields", t => {
  // Arrange
  const { home, dayDirectory, referencePath } = dossier(t)
  const response = responseWithEntries([stoppedEntry, { ...stoppedEntry, id: 2, hours: 0 }])

  // Act
  const result = runCapture(home, { response })

  // Assert
  assert.equal(result.status, 0, result.stderr)
  const { capturedAt, ...snapshot } = JSON.parse(readFileSync(referencePath, "utf8"))
  assert.ok(Number.isFinite(Date.parse(capturedAt)))
  assert.deepEqual(snapshot, {
    format: "omp-worklog/calibration-reference",
    version: 1,
    source: "ice-fog-time",
    spentDate: date,
    entries: [entry],
  })
  assert.equal(statSync(dayDirectory).mode & 0o777, 0o700)
  assert.equal(statSync(referencePath).mode & 0o777, 0o600)
  assert.equal(result.stdout.trim(), `Saved 1 entry to ${cohort}/${date}/reference.json in the private calibration dossier.`)
})

test("when a day already has a reference, another capture leaves the first snapshot unchanged", t => {
  // Arrange
  const { home, referencePath } = dossier(t)
  assert.equal(runCapture(home, { response: responseWithEntries([stoppedEntry]) }).status, 0)
  const original = readFileSync(referencePath, "utf8")

  // Act
  const result = runCapture(home, { response: responseWithEntries([{ ...stoppedEntry, hours: 2 }]) })

  // Assert
  assert.equal(result.status, 1)
  assert.match(result.stderr, /already has a reference snapshot/)
  assert.equal(readFileSync(referencePath, "utf8"), original)
})

test("when a day directory is a symlink outside the dossier, capture refuses to save there", t => {
  // Arrange
  const { home, dayDirectory } = dossier(t)
  symlinkSync(home, dayDirectory)

  // Act
  const result = runCapture(home, { response: responseWithEntries([stoppedEntry]) })

  // Assert
  assert.equal(result.status, 1)
  assert.match(result.stderr, /calibration day must be an existing owner-only directory/)
  assert.equal(existsSync(join(home, "reference.json")), false)
})

const unavailableDays = [
  { name: "independent confirmation was omitted", options: { args: [date, "--cohort", cohort] }, error: /Confirm the Ice Fog Time entries independently/ },
  { name: "the date is not a calendar day", options: { args: ["2023-02-29", "--cohort", cohort, "--confirmed-independent"] }, error: /real calendar date/ },
  { name: "the cohort name escapes the dossier", options: { args: [date, "--cohort", "../outside", "--confirmed-independent"] }, error: /folder directly inside/ },
  { name: "no API key is set", options: { key: "" }, error: /Set ICE_FOG_TIME_API_KEY locally/ },
  { name: "the API rejects the key", options: { response: { status: 401, body: "Untrusted provider body" } }, error: /^Ice Fog Time rejected the personal API key\. Check ICE_FOG_TIME_API_KEY locally\.\n$/ },
  { name: "the response is not JSON", options: { response: { body: "<html>Sign in</html>" } }, error: /did not return a readable reference response/ },
  { name: "the response advertises a next page", options: { response: { ...responseWithEntries([stoppedEntry]), headers: { Link: '</page-2>; rel="next"' } } }, error: /returned a partial page/ },
  { name: "the response is HTTP partial content", options: { response: { ...responseWithEntries([stoppedEntry]), status: 206 } }, error: /returned a partial response/ },
  { name: "the response is for another day", options: { response: responseWithEntries([stoppedEntry], { to: "2024-03-01" }) }, error: /did not return the complete requested day/ },
  { name: "the response adds pagination metadata", options: { response: responseWithEntries([stoppedEntry], { nextPage: 2 }) }, error: /did not return the complete requested day/ },
  { name: "an entry falls outside the requested day", options: { response: responseWithEntries([{ ...stoppedEntry, spentDate: "2024-03-01" }]) }, error: /invalid or duplicate entry/ },
  { name: "an entry appears twice", options: { response: responseWithEntries([stoppedEntry, stoppedEntry]) }, error: /invalid or duplicate entry/ },
  { name: "an entry still has a running timer", options: { response: responseWithEntries([stoppedEntry, { ...stoppedEntry, id: 2, hours: 0, timerStartedAt: `${date}T16:00:00Z` }]) }, error: /Stop the running Ice Fog Time timer/ },
  { name: "there are only zero-hour placeholders", options: { response: responseWithEntries([{ ...stoppedEntry, hours: 0 }]) }, error: /No positive-duration Ice Fog Time entries/ },
]

for (const { name, options, error } of unavailableDays) {
  test(`when ${name}, capture leaves the dossier unchanged`, t => {
    // Arrange
    const { home, dayDirectory } = dossier(t)

    // Act
    const result = runCapture(home, options)

    // Assert
    assert.equal(result.status, 1)
    assert.match(result.stderr, error)
    assert.equal(existsSync(dayDirectory), false)
  })
}
