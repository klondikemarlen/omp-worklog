import { projectTimeEvidenceEntries, readProjectTimeState } from "./project-time.js"

export const EVIDENCE_GAP_ARGUMENTS = "FROM TO --project PROJECT [--labels]"
export const EVIDENCE_GAP_TIME_HELP = "Use YYYY-MM-DDTHH:MM (local time), optionally with Z or a ±HH:MM offset."
export const EVIDENCE_GAP_TITLE = "Project Time evidence gaps"

const CLASS_LABELS = {
  selected: "Selected project",
  other: "Human-active outside selected project",
  unobserved: "Unobserved",
}
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d)(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/

export function parseEvidenceGapArgs([from, to, ...flags]) {
  if (!TIMESTAMP.test(from ?? "") || !TIMESTAMP.test(to ?? "")) return null

  let project
  let showLabels = false
  for (let index = 0; index < flags.length; index += 1) {
    const flag = flags[index]
    if (flag === "--project" && project === undefined) {
      project = flags[++index]
      if (!project?.trim() || project.startsWith("--")) return null
    } else if (flag === "--labels" && !showLabels) {
      showLabels = true
    } else {
      return null
    }
  }
  return project === undefined ? null : { from, to, project, showLabels }
}

export function evidenceGapLines(args, logPath) {
  const { from, to, project, showLabels } = args
  const startAtMs = parseTimestamp(from, "FROM")
  const endAtMs = parseTimestamp(to, "TO")
  if (endAtMs <= startAtMs) throw new Error("TO must be later than FROM.")

  let state
  try {
    state = readProjectTimeState(logPath)
  } catch {
    throw new Error("Could not read Project Time evidence. Check that your local ledger or snapshot exists and is readable.")
  }
  const entries = projectTimeEvidenceEntries(state)
  const { totals, spans } = partitionEvidence(entries, { project, startAtMs, endAtMs, showLabels })
  const lines = [`Project: ${displayProject(project)}`]
  for (const [kind, label] of Object.entries(CLASS_LABELS)) {
    lines.push(`${label}: ${formatDuration(totals[kind])}`)
  }
  lines.push("Agent elapsed excluded. Unobserved does not mean inactive.", "")
  for (const span of spans) {
    lines.push(`${CLASS_LABELS[span.kind]} · ${formatDuration(span.endAtMs - span.startAtMs)}`)
    lines.push(`  ${formatLocalTimestamp(span.startAtMs)} → ${formatLocalTimestamp(span.endAtMs)}`)
    if (span.projects?.length) lines.push(`  Projects: ${span.projects.map(displayProject).join(", ")}`)
  }
  return lines
}

function partitionEvidence(entries, { project, startAtMs, endAtMs, showLabels }) {
  const edges = []
  for (const entry of entries) {
    if (entry?.sourceKind !== "human_active") continue

    const { startAtMs: start, endAtMs: end } = entry
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) {
      throw new Error("Project Time evidence contains an invalid human-active interval.")
    }
    if (end <= startAtMs || start >= endAtMs) continue

    const label = typeof entry.project === "string" && entry.project.trim() ? entry.project : null
    edges.push({ at: Math.max(start, startAtMs), label, delta: 1 })
    edges.push({ at: Math.min(end, endAtMs), label, delta: -1 })
  }
  edges.sort((left, right) => left.at - right.at)

  const activeProjects = new Map()
  const totals = { selected: 0, other: 0, unobserved: 0 }
  const spans = []
  let cursor = startAtMs

  function recordSpan(until) {
    if (until === cursor) return

    let kind = "unobserved"
    if (activeProjects.has(project)) kind = "selected"
    else if (activeProjects.size > 0) kind = "other"

    totals[kind] += until - cursor
    const projects = showLabels ? [...activeProjects.keys()].sort(compareLabels) : undefined
    const previous = spans.at(-1)
    if (previous?.kind === kind && sameLabels(previous.projects, projects)) {
      previous.endAtMs = until
    } else {
      spans.push({ startAtMs: cursor, endAtMs: until, kind, projects })
    }
    cursor = until
  }

  for (const { at, label, delta } of edges) {
    recordSpan(at)
    const count = (activeProjects.get(label) ?? 0) + delta
    if (count === 0) activeProjects.delete(label)
    else activeProjects.set(label, count)
  }
  recordSpan(endAtMs)
  return { totals, spans }
}

function sameLabels(left, right) {
  return left === right || (left?.length === right?.length && left.every((label, index) => label === right[index]))
}

function compareLabels(left, right) {
  if (left === null) return right === null ? 0 : 1
  if (right === null) return -1

  return left.localeCompare(right)
}

function displayProject(project) {
  if (project === null) return "(unassigned)"

  return JSON.stringify(project).replace(/[\u007f-\u009f]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`)
}

function parseTimestamp(value, boundary) {
  const [, local, offset] = TIMESTAMP.exec(value)
  const utc = Date.parse(`${local}Z`)
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 16) !== local) {
    throw new Error(`${boundary} must be a real calendar date and time.`)
  }
  const milliseconds = Date.parse(value)
  if (offset === undefined && !formatLocalTimestamp(milliseconds).startsWith(local)) {
    throw new Error(`${boundary} does not exist in local time. Choose a valid time or provide an explicit UTC offset.`)
  }
  return milliseconds
}

function formatLocalTimestamp(milliseconds) {
  const offsetMinutes = -new Date(milliseconds).getTimezoneOffset()
  const local = new Date(milliseconds + offsetMinutes * 60_000).toISOString().replace(/(?:\.000)?Z$/, "")
  const absoluteOffset = Math.abs(offsetMinutes)
  const offsetHours = Math.floor(absoluteOffset / 60)
  return `${local}${offsetMinutes < 0 ? "-" : "+"}${pad(offsetHours)}:${pad(absoluteOffset % 60)}`
}

function formatDuration(milliseconds) {
  const hours = Math.floor(milliseconds / 3_600_000)
  const minutes = Math.floor(milliseconds / 60_000) % 60
  const seconds = Math.floor(milliseconds / 1000) % 60
  const fraction = milliseconds % 1000
  const duration = `${hours}:${pad(minutes)}:${pad(seconds)}`
  return fraction === 0 ? duration : `${duration}.${String(fraction).padStart(3, "0")}`
}

function pad(number) {
  return String(number).padStart(2, "0")
}
