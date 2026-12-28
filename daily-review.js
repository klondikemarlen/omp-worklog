const MAIN_ACTIONS = ["Submit to Harvest", "Save and close", "Refresh evidence"]
const ENTRY_ACTIONS = ["Edit entry", "Mark reviewed", "Exclude entry", "Back"]

function formatDuration(milliseconds) {
  const hours = Math.floor(milliseconds / 3_600_000)
  const minutes = Math.floor(milliseconds % 3_600_000 / 60_000)
  const seconds = Math.floor(milliseconds % 60_000 / 1000)
  const fraction = milliseconds % 1000
  const renderedSeconds = fraction === 0
    ? String(seconds).padStart(2, "0")
    : `${String(seconds).padStart(2, "0")}.${String(fraction).padStart(3, "0")}`
  return `${hours}:${String(minutes).padStart(2, "0")}:${renderedSeconds}`
}

function parseDuration(value) {
  const match = /^(\d+):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value.trim())
  if (!match) return null

  const hours = Number(match[1])
  const minutes = Number(match[2])
  const seconds = Number(match[3] || 0)
  const milliseconds = Number((match[4] || "").padEnd(3, "0") || 0)
  if (minutes > 59 || seconds > 59) return null

  const total = hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + milliseconds
  return Number.isSafeInteger(total) ? total : null
}

function entryValidationError(entry) {
  if (!Number.isSafeInteger(entry.milliseconds) || entry.milliseconds <= 0) {
    return "Enter a duration greater than zero in H:MM[:SS[.sss]] format."
  }
  if (!Number.isSafeInteger(entry.candidateMilliseconds) || entry.candidateMilliseconds <= 0) {
    return "The evidence candidate is invalid. Refresh evidence before reviewing this entry."
  }
  if (Object.hasOwn(entry, "adjustmentReason") && typeof entry.adjustmentReason !== "string") {
    return "Enter a valid adjustment reason."
  }
  if (entry.milliseconds > entry.candidateMilliseconds && !entry.adjustmentReason?.trim()) {
    return "Enter an adjustment reason for time above the evidence candidate."
  }
  if (typeof entry.project !== "string" || !entry.project.trim()) return "Enter a destination project."
  if (typeof entry.task !== "string" || !entry.task.trim()) return "Enter a destination task."
  if (typeof entry.notes !== "string" || !entry.notes.trim()) return "Enter a factual note."
}

function isReadyToSubmit(batch) {
  return batch.entries.length > 0 && batch.entries.every(entry => entry.reviewed === true && !entryValidationError(entry))
}

function entryLabel(entry, index) {
  const reviewState = entry.reviewed ? "reviewed" : "unreviewed"
  const correction = entry.milliseconds > entry.candidateMilliseconds ? " — human correction" : ""
  return `${index + 1}. ${entry.localProject} — ${reviewState}${correction} — ${formatDuration(entry.milliseconds)}`
}

function entryDescription(entry) {
  const humanActive = formatDuration(entry.humanActiveMilliseconds || 0)
  const agentTurns = formatDuration(entry.agentTurnMilliseconds || 0)
  const uncertainty = entry.reviewReasons?.length
    ? `Review uncertainty: ${entry.reviewReasons.map(reason => reason.replaceAll("_", " ")).join("; ")}. Historical blockers/progress are not reconstructed.`
    : "Review uncertainty: confirm progress and user blockers; historical details are not reconstructed."
  return [
    "Concurrent-project overlap is retained; intervals within each project are unioned.",
    `Human-active: ${humanActive}; AI observations: ${agentTurns}; candidate: ${formatDuration(entry.candidateMilliseconds)}; reviewed duration: ${formatDuration(entry.milliseconds)}.`,
    `Human correction: ${entry.milliseconds > entry.candidateMilliseconds ? "yes" : "no"}. Adjustment reason: ${entry.adjustmentReason || "none"}.`,
    `Destination: ${entry.project || "required"} / ${entry.task || "required"}. Note: ${entry.notes || "required"}.`,
    uncertainty,
  ].join(" ")
}

function mainOptions(batch) {
  const rows = batch.entries.map((entry, index) => ({
    label: entryLabel(entry, index),
    description: entryDescription(entry),
  }))
  if (batch.entries.length > 0) {
    rows.push({ label: MAIN_ACTIONS[0], description: isReadyToSubmit(batch)
      ? "Approve this reviewed batch and submit it to Harvest."
      : "Unavailable until every retained entry is reviewed and has a valid destination, note, duration, and correction reason when needed." })
  }
  rows.push({ label: MAIN_ACTIONS[1], description: "Save progress privately and close without approval." })
  rows.push({ label: MAIN_ACTIONS[2], description: "Replace this draft with refreshed evidence after confirmation." })
  return rows
}

function textField(value) {
  return typeof value === "string" ? value : ""
}

function escapeHtml(value) {
  return textField(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}

function entryForm(entry, fields, validationError) {
  return `<form>
  <h2>Edit worklog entry: ${escapeHtml(entry.localProject)}</h2>
  <p>Evidence candidate: ${formatDuration(entry.candidateMilliseconds)}. This form saves a private draft only.</p>
  ${validationError ? `<p><strong>${validationError}</strong></p>` : ""}
  <label>Duration (H:MM[:SS[.sss]]) <input name="duration" value="${escapeHtml(fields.duration)}" required></label>
  <label>Adjustment reason (required above candidate) <textarea name="adjustmentReason">${escapeHtml(fields.adjustmentReason)}</textarea></label>
  <label>Destination project <input name="project" value="${escapeHtml(fields.project)}" required></label>
  <label>Destination task <input name="task" value="${escapeHtml(fields.task)}" required></label>
  <label>Factual note <textarea name="notes" required>${escapeHtml(fields.notes)}</textarea></label>
</form>`
}

async function editEntry(ui, entry, save) {
  let fields = {
    duration: formatDuration(entry.milliseconds),
    adjustmentReason: entry.adjustmentReason,
    project: entry.project,
    task: entry.task,
    notes: entry.notes,
  }
  let validationError
  while (true) {
    const answer = await ui.formDialog(entryForm(entry, fields, validationError))
    if (!answer || answer.timedOut) return

    fields = answer.data
    const changes = {
      milliseconds: parseDuration(textField(fields.duration)),
      adjustmentReason: textField(fields.adjustmentReason).trim(),
      project: textField(fields.project).trim(),
      task: textField(fields.task).trim(),
      notes: textField(fields.notes).trim(),
    }
    validationError = entryValidationError({ ...changes, candidateMilliseconds: entry.candidateMilliseconds })
    if (validationError) continue

    Object.assign(entry, changes, { reviewed: false })
    save()
    return
  }
}

function markReviewed(ui, entry, save) {
  const validationError = entryValidationError(entry)
  if (validationError) {
    ui.notify(validationError, "error")
    return false
  }
  entry.reviewed = true
  save()
  return true
}

async function reviewEntry(batch, index, ui, save) {
  const entry = batch.entries[index]
  while (true) {
    const selection = await ui.select(entryLabel(entry, index), ENTRY_ACTIONS)
    if (selection === undefined || selection === "Back") return

    if (selection === "Edit entry") {
      await editEntry(ui, entry, save)
    } else if (selection === "Mark reviewed" && markReviewed(ui, entry, save)) {
      return
    } else if (selection === "Exclude entry") {
      batch.entries.splice(index, 1)
      save()
      return
    }
  }
}

/**
 * Runs the native daily-review dialogs and persists each committed draft change.
 * The caller owns private storage and the single approval transition.
 */
export async function reviewDailyWorklog(batch, ui, save) {
  const persist = () => {
    batch.approved = false
    save(batch)
  }
  while (true) {
    const selection = await ui.select(`Daily worklog review — ${batch.from}`, mainOptions(batch))
    if (selection === undefined || selection === MAIN_ACTIONS[1]) return { action: "save", batch }
    if (selection === MAIN_ACTIONS[2]) return { action: "refresh", batch }
    if (selection === MAIN_ACTIONS[0]) {
      if (!isReadyToSubmit(batch)) {
        ui.notify("Review every retained entry and provide a valid destination, factual note, duration, and correction reason when needed before submitting.", "error")
        continue
      }
      return { action: "submit", batch }
    }

    const index = batch.entries.findIndex((entry, entryIndex) => entryLabel(entry, entryIndex) === selection)
    if (index !== -1) await reviewEntry(batch, index, ui, persist)
  }
}
