import { randomUUID } from "node:crypto"
import { closeSync, linkSync, lstatSync, mkdirSync, openSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const ENTRIES_URL = "https://time.icefoganalytics.com/api/v1/time-entries"
const REFERENCE_FILE = "reference.json"
const REQUEST_TIMEOUT_MS = 15_000

export async function captureIceFogTimeReference({ date, cohort, key, request = fetch }) {
  validateCapture(date, cohort, key)
  const root = join(homedir(), ".omp", "worklog-calibration")
  const cohortDirectory = join(root, cohort)
  const dayDirectory = join(cohortDirectory, date)
  const referencePath = join(dayDirectory, REFERENCE_FILE)
  requirePrivateDirectory(root, "calibration dossier")
  requirePrivateDirectory(cohortDirectory, "calibration cohort")
  requirePrivateDirectory(dayDirectory, "calibration day", { allowMissing: true })
  if (pathExists(referencePath)) throw new Error("That day already has a reference snapshot. Nothing was replaced.")

  const entries = await readReferenceEntries(date, key, request)
  mkdirSync(dayDirectory, { mode: 0o700, recursive: true })
  requirePrivateDirectory(dayDirectory, "calibration day")
  const snapshot = {
    format: "omp-worklog/calibration-reference",
    version: 1,
    source: "ice-fog-time",
    spentDate: date,
    capturedAt: new Date().toISOString(),
    entries,
  }
  saveReference(referencePath, dayDirectory, snapshot)
  return { entryCount: entries.length }
}

function validateCapture(date, cohort, key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) throw new Error("DATE must be a local calendar date (YYYY-MM-DD).")

  const parsed = new Date(`${date}T00:00:00Z`)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error("DATE must be a real calendar date (YYYY-MM-DD).")
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(cohort ?? "")) {
    throw new Error("--cohort must name an existing folder directly inside the private calibration dossier.")
  }
  if (!key?.trim()) throw new Error("Set ICE_FOG_TIME_API_KEY locally before capturing a reference. Do not paste it into chat.")
}

function requirePrivateDirectory(directory, label, { allowMissing = false } = {}) {
  const info = pathInfo(directory)
  if (!info && allowMissing) return
  if (!info?.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error(`The ${label} must be an existing owner-only directory, not a symlink.`)
  }
}

function pathInfo(path) {
  try {
    return lstatSync(path)
  } catch (error) {
    if (error.code !== "ENOENT") throw error
  }
}

function pathExists(path) {
  return Boolean(pathInfo(path))
}

async function readReferenceEntries(date, key, request) {
  const url = new URL(ENTRIES_URL)
  url.searchParams.set("from", date)
  url.searchParams.set("to", date)

  let response
  try {
    response = await request(url, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${key.trim()}` },
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    throw new Error("Could not reach the Ice Fog Time personal API without redirects. No reference was saved.")
  }
  if (response.status === 206 || response.headers.has("content-range")) {
    await response.body?.cancel()
    throw new Error("Ice Fog Time returned a partial response. No reference was saved.")
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403) {
      throw new Error("Ice Fog Time rejected the personal API key. Check ICE_FOG_TIME_API_KEY locally.")
    }
    throw new Error(`Ice Fog Time returned HTTP ${response.status}. No reference was saved.`)
  }
  if (/\brel\s*=\s*"?next\b/i.test(response.headers.get("link") ?? "")) {
    await response.body?.cancel()
    throw new Error("Ice Fog Time returned a partial page. No reference was saved.")
  }

  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error("Ice Fog Time did not return a readable reference response. No reference was saved.")
  }
  if (payload?.from !== date || payload?.to !== date || !Array.isArray(payload.timeEntries) || Object.keys(payload).length !== 3) {
    throw new Error("Ice Fog Time did not return the complete requested day. No reference was saved.")
  }

  const seen = new Set()
  const entries = []
  for (const entry of payload.timeEntries) {
    if (!entry || entry.spentDate !== date || !isId(entry.id) || !isId(entry.projectId) || !isId(entry.taskId) ||
        !Number.isFinite(entry.hours) || entry.hours < 0 || !Object.hasOwn(entry, "timerStartedAt") || seen.has(entry.id)) {
      throw new Error("Ice Fog Time returned an invalid or duplicate entry. No reference was saved.")
    }
    if (entry.timerStartedAt !== null) throw new Error("Stop the running Ice Fog Time timer before capturing the day.")

    seen.add(entry.id)
    if (entry.hours > 0) {
      entries.push({ id: entry.id, spentDate: date, projectId: entry.projectId, taskId: entry.taskId, hours: entry.hours })
    }
  }
  if (entries.length === 0) throw new Error("No positive-duration Ice Fog Time entries were available for that day.")

  return entries
}

function isId(value) {
  return Number.isSafeInteger(value) && value > 0
}

function saveReference(referencePath, dayDirectory, snapshot) {
  const pending = join(dayDirectory, `.reference-${randomUUID()}.tmp`)
  const fd = openSync(pending, "wx", 0o600)
  try {
    try {
      writeFileSync(fd, `${JSON.stringify(snapshot, null, 2)}\n`)
    } finally {
      closeSync(fd)
    }
    linkSync(pending, referencePath)
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("That day already has a reference snapshot. Nothing was replaced.")

    throw error
  } finally {
    unlinkSync(pending)
  }
}
