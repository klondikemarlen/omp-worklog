import { appendFileSync, constants, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { formatProjectTimeGeneratedSummary, projectTimeSummaryPrompt } from "./project-time.js"
import { worklogDirectory } from "./worklog-workflow.js"

export const TIMESHEET_SUMMARY_WIDGET = "omp-worklog-timesheet-summary"

const USAGE_FILENAME = "timesheet-summary-usage.jsonl"
const OPERATION = "timesheet-summary"
const WIDGET_OPTIONS = { placement: "aboveEditor" }

export async function requestTimesheetSummary(pi, ctx, plan, { dataDirectory, streamSummary = completeSummaryStream }) {
  const model = ctx.model
  const useWidget = ctx.hasUI && typeof ctx.ui.setWidget === "function"
  let summary = ""

  if (model) {
    if (useWidget) ctx.ui.setWidget(TIMESHEET_SUMMARY_WIDGET, ["Generating work summary…"], WIDGET_OPTIONS)
    try {
      const apiKey = await ctx.modelRegistry.getApiKey(model)
      const messages = [{
        role: "user",
        content: [{ type: "text", text: projectTimeSummaryPrompt(plan) }],
        timestamp: Date.now(),
      }]
      let response
      let outcome = "failed"
      let accountingFailed = false
      const record = (attempt, attemptOutcome) => {
        if (!recordAttempt({ dataDirectory }, attempt, model, attemptOutcome)) accountingFailed = true
      }
      try {
        response = await streamSummary(model, { messages }, {
          apiKey,
          onDiscardedAttempt(attempt, reason) {
            record(attempt, reason === "empty-completion" ? "empty" : "failed")
          },
        })
        if (response.stopReason === "error" || response.stopReason === "aborted") {
          throw new Error("Summary did not complete.")
        }
        summary = response.content.filter(part => part.type === "text").map(part => part.text).join("\n")
        outcome = summary.trim() ? "completed" : "empty"
      } finally {
        record(response, outcome)
        if (accountingFailed) {
          ctx.ui.notify("Could not record timesheet summary token usage.", "warning")
        }
      }
    } catch {
      ctx.ui.notify("Could not generate Project Time summary; showing totals only.", "warning")
    }
  }

  const content = formatProjectTimeGeneratedSummary(summary, plan)
  if (useWidget) {
    ctx.ui.setWidget(TIMESHEET_SUMMARY_WIDGET, content.split("\n"), WIDGET_OPTIONS)
    return
  }

  pi.sendMessage({
    customType: TIMESHEET_SUMMARY_WIDGET,
    content,
    display: true,
    attribution: "assistant",
  }, { triggerTurn: false })
}

async function completeSummaryStream(model, context, options) {
  const { stream } = await import("@oh-my-pi/pi-ai")
  // Unlike complete(), stream() does not retry thinking-loop failures at the SDK façade.
  return stream(model, context, options).result()
}

function recordAttempt(options, response, model, outcome) {
  try {
    const directory = worklogDirectory(options)
    const usage = response?.usage
    const hasUsage = usage && (usage.totalTokens !== 0 || [usage.input, usage.output, usage.cacheRead, usage.cacheWrite].some(count => count > 0))
    const record = {
      operation: OPERATION,
      provider: modelIdentifier(response?.provider ?? model.provider),
      model: modelIdentifier(response?.model ?? model.id),
      outcome,
      input: tokenCount(hasUsage ? usage.input : undefined),
      output: tokenCount(hasUsage ? usage.output : undefined),
      cacheRead: tokenCount(hasUsage ? usage.cacheRead : undefined),
      cacheWrite: tokenCount(hasUsage ? usage.cacheWrite : undefined),
    }
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    appendFileSync(join(directory, USAGE_FILENAME), `${JSON.stringify(record)}\n`, {
      flag: constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW,
      mode: 0o600,
    })
    return true
  } catch {
    return false
  }
}

function modelIdentifier(value) {
  // Keep route identifiers, not URLs, absolute paths, or arbitrary diagnostics.
  return typeof value === "string" && /^[\w][\w.:-]*(?:\/[\w][\w.:-]*)*$/.test(value) ? value : null
}

function tokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function formatTimesheetSummaryUsage(options) {
  let journal
  try {
    journal = readFileSync(join(worklogDirectory(options), USAGE_FILENAME), {
      encoding: "utf8",
      flag: constants.O_RDONLY | constants.O_NOFOLLOW,
    })
  } catch (error) {
    if (error.code === "ENOENT") return "No timesheet summary attempts recorded."
    return "Could not read local timesheet summary token usage."
  }

  const lines = ["Timesheet summary usage (reported tokens, one row per attempt)"]
  for (const line of journal.split("\n")) {
    if (!line) continue

    try {
      const attempt = JSON.parse(line)
      const provider = modelIdentifier(attempt.provider) ?? "unknown"
      const model = modelIdentifier(attempt.model) ?? "unknown"
      const outcome = ["completed", "failed", "empty"].includes(attempt.outcome) ? attempt.outcome : "unknown"
      const tokens = field => tokenCount(attempt[field]) ?? "unknown"
      lines.push(`${OPERATION} ${provider}/${model} (${outcome}): input ${tokens("input")}, output ${tokens("output")}, cache read ${tokens("cacheRead")}, cache write ${tokens("cacheWrite")}`)
    } catch {
      lines.push("Unreadable timesheet summary attempt; token counts unknown.")
    }
  }
  return lines.length > 1 ? lines.join("\n") : "No timesheet summary attempts recorded."
}
