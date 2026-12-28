import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"

import ompWorklogExtension, { createProjectTimeDraftTool, createProjectTimeProjectNamesLoader, createTimeOffTool, ompWorklogArgumentCompletions, parseCommandArguments, parseOmpWorklogArguments, timeOffArguments } from "../index.js"

const schema = () => ({
  regex() { return this },
  min() { return this },
  int() { return this },
  optional() { return this },
})
const z = {
  string: schema,
  number: schema,
  boolean: schema,
  array: schema,
  object: shape => ({
    shape,
    refinements: [],
    refine(predicate) {
      this.refinements.push(predicate)
      return this
    },
  }),
}

test("when creating CLI arguments, it normalizes supplied parameters", () => {
  // Arrange
  const namedTimeOff = {
    from: "2026-07-17",
    to: "2026-07-20",
    project: " Time Off - Marlen ",
    task: " Vacation / PTO ",
    hours: 7.5,
    notes: " Vacation ",
    dryRun: true,
  }
  const identifiedTimeOff = {
    from: "2026-07-17",
    to: "2026-07-20",
    projectId: 123,
    taskId: 456,
    holidayRegions: [" US_CA ", "ca_yt", " "],
  }

  // Act
  const namedArguments = timeOffArguments(namedTimeOff)
  const identifiedArguments = timeOffArguments(identifiedTimeOff, { defaultHours: 6.5, holidayRegions: ["ca_yt", "CA_YT"] })

  // Assert
  assert.deepEqual(
    namedArguments,
    [
      "time-off", "2026-07-17", "2026-07-20", "--project", "Time Off - Marlen", "--task", "Vacation / PTO",
      "--hours", "7.5", "--notes", "Vacation", "--dry-run",
    ],
  )
  assert.deepEqual(
    identifiedArguments,
    [
      "time-off", "2026-07-17", "2026-07-20", "--project-id", "123", "--task-id", "456",
      "--hours", "6.5", "--holiday-region", "ca_yt", "--holiday-region", "us_ca",
    ],
  )
})



test("when reading local evidence, it creates a review-only draft", async () => {
  // Arrange
  const loads = []
  const tool = createProjectTimeDraftTool(z, {
    loadTransform: async options => {
      loads.push(options)
      return {
        sourceKind: "human_active",
        entries: [{
          spentDate: "2026-07-20",
          project: "wrap",
          task: "Review destination",
          destination: "Local Project Time project — no configured Harvest destination; choose a Harvest project and task before submitting.",
          milliseconds: 5_430_000,
          sources: [{ spentDate: "2026-07-20", project: "wrap", repositoryId: "repo-a", sourceKind: "human_active", activity: "Build", milliseconds: 5_430_000 }],
        }],
        excluded: [],
      }
    },
  })

  // Act
  const result = await tool.execute("draft", { from: "2026-07-20", to: "2026-07-20" })

  // Assert
  assert.equal(tool.approval, "read")
  assert.deepEqual(loads, [{
    from: "2026-07-20",
    to: "2026-07-20",
    sourceKind: "human_active",
    applyMappings: true,
    mappings: new Map(),
    logPath: undefined,
  }])
  assert.match(result.content[0].text, /Project: wrap\nTask: Review destination\nDestination: Local Project Time project/)
  assert.match(result.content[0].text, /Duration: 1:30:30\nNotes \(required before submitting\)\n- Add a factual Harvest note; automatic activity labels are reference only\.\nSource evidence/)
})


test("when time off is requested, it registers an approved write tool", async () => {
  // Arrange
  const calls = []
  const tool = createTimeOffTool(z, {
    command: "omp-worklog",
    run: async (...args) => {
      calls.push(args)
      return { code: 0, stdout: "Created 2026-07-17", stderr: "" }
    },
  })

  // Act
  const result = await tool.execute(
    "call-1",
    { from: "2026-07-17", to: "2026-07-17", project: "Time Off - Marlen", task: "Vacation / PTO" },
    undefined,
    undefined,
    { cwd: "/tmp" },
  )

  // Assert
  assert.equal(tool.approval, "write")
  const accepts = params => tool.parameters.refinements.every(refinement => refinement(params))
  assert.equal(accepts({ project: "PTO", task: "Vacation" }), true)
  assert.equal(accepts({ projectId: 123, taskId: 456 }), true)
  assert.equal(accepts({}), false)
  assert.equal(accepts({ project: "PTO" }), false)
  assert.equal(accepts({ project: "PTO", task: "Vacation", projectId: 123, taskId: 456 }), false)
  const unconfiguredTool = createTimeOffTool(z, { holidayRegions: "" })
  const acceptsUnconfigured = params => unconfiguredTool.parameters.refinements.every(refinement => refinement(params))
  assert.equal(acceptsUnconfigured({ project: "PTO", task: "Vacation" }), false)
  assert.equal(acceptsUnconfigured({ project: "PTO", task: "Vacation", holidayRegions: ["ca_yt"] }), true)
  assert.deepEqual(calls, [[
    "omp-worklog",
    [
      "time-off", "2026-07-17", "2026-07-17", "--project", "Time Off - Marlen", "--task", "Vacation / PTO",
      "--hours", "7", "--holiday-region", "ca_yt",
    ],
    { cwd: "/tmp", signal: undefined },
  ]])
  assert.equal(result.content[0].text, "Created 2026-07-17")
})

test("when time-off hours are nonpositive or nonfinite, it rejects the request", () => {
  // Arrange
  const tool = createTimeOffTool(z)
  const assignment = { project: "PTO", task: "Vacation" }

  // Act
  const accepted = [0, -1, NaN, Infinity, -Infinity].map(hours =>
    tool.parameters.refinements.every(refinement => refinement({ ...assignment, hours })))

  // Assert
  assert.deepEqual(accepted, [false, false, false, false, false])
})

test("when time-off hours are fractional or omitted, it accepts the request", () => {
  // Arrange
  const tool = createTimeOffTool(z)
  const assignment = { project: "PTO", task: "Vacation" }

  // Act
  const accepted = [undefined, 0.001, 0.25, 7.5].map(hours =>
    tool.parameters.refinements.every(refinement => refinement({ ...assignment, hours })))

  // Assert
  assert.deepEqual(accepted, [true, true, true, true])
})

test("when defaults and explicit regions are configured, it includes both", async () => {
  // Arrange
  const calls = []
  const tool = createTimeOffTool(z, {
    defaultHours: 6.5,
    holidayRegions: "ca_yt, ca",
    run: async (...args) => {
      calls.push(args)
      return { code: 0, stdout: "Created", stderr: "" }
    },
  })

  // Act
  await tool.execute(
    "call-2",
    {
      from: "2026-08-17",
      to: "2026-08-28",
      project: "Time Off - Marlen",
      task: "Vacation / PTO",
      holidayRegions: ["us_ca"],
    },
    undefined,
    undefined,
    { cwd: "/tmp" },
  )

  // Assert
  assert.deepEqual(calls[0][1], [
    "time-off", "2026-08-17", "2026-08-28", "--project", "Time Off - Marlen", "--task", "Vacation / PTO",
    "--hours", "6.5", "--holiday-region", "ca_yt", "--holiday-region", "ca", "--holiday-region", "us_ca",
  ])
})

test("when completing timesheet arguments, it suggests contextual values", () => {
  // Arrange
  const projects = ["Ice Fog Analytics", "wrap", "WRAP"]

  // Act
  const root = ompWorklogArgumentCompletions("")
  const prefix = ompWorklogArgumentCompletions("ti")
  const dates = ompWorklogArgumentCompletions("timesheet ")
  const timesheet = ompWorklogArgumentCompletions("timesheet")
  const todayPrefix = ompWorklogArgumentCompletions("timesheet t")
  const todayOptions = ompWorklogArgumentCompletions("timesheet today ")
  const projectOptions = ompWorklogArgumentCompletions("timesheet today --project ", projects)
  const projectPrefix = ompWorklogArgumentCompletions("timesheet today --project w", projects)
  const spacedProject = ompWorklogArgumentCompletions("timesheet today --project Ice F", projects)
  const preservedProject = ompWorklogArgumentCompletions("timesheet today --project w", [" wrap "])
  const selectedProject = ompWorklogArgumentCompletions("timesheet today --project i", projects)[0].value
  const contextualOptions = ompWorklogArgumentCompletions("timesheet today --project WRAP ")
  const contextualHelp = contextualOptions.find(item => item.label === "--help")
  const afterSummary = ompWorklogArgumentCompletions("timesheet today --summary ")
  const projectAfterSummary = ompWorklogArgumentCompletions("timesheet today --summary --project w", projects)
  const parsedProject = parseOmpWorklogArguments(selectedProject)
  const parsedContextualHelp = parseOmpWorklogArguments(contextualHelp.value)
  const invalidInputs = [
    ompWorklogArgumentCompletions(`${contextualHelp.value} `),
    ompWorklogArgumentCompletions("timesheet nonsense "),
    ompWorklogArgumentCompletions("timesheet today extra "),
    ompWorklogArgumentCompletions("today "),
    ompWorklogArgumentCompletions("aggregate "),
  ]

  // Assert
  assert.deepEqual(root.map(item => item.value), ["review", "timesheet", "usage", "stats", "gaps", "plan", "submit", "help"])
  assert.deepEqual(prefix.map(item => item.value), ["timesheet"])
  assert.deepEqual(dates.slice(0, 2).map(item => item.value), ["timesheet today", "timesheet yesterday"])
  assert.match(dates[2].value, /^timesheet \d{4}-\d{2}-\d{2}$/)
  assert.deepEqual(timesheet.map(item => item.value), ["timesheet"])
  assert.deepEqual(todayPrefix.map(item => item.value), ["timesheet today"])
  assert.deepEqual(todayOptions.map(item => item.value), ["timesheet today --project", "timesheet today --summary", "timesheet today --help"])
  assert.deepEqual(afterSummary.map(item => item.value), ["timesheet today --summary --project", "timesheet today --summary --help"])
  assert.deepEqual(projectAfterSummary.map(item => item.value), ["timesheet today --summary --project wrap", "timesheet today --summary --project WRAP"])
  assert.deepEqual(projectOptions.map(item => item.value), ["timesheet today --project \"Ice Fog Analytics\"", "timesheet today --project wrap", "timesheet today --project WRAP"])
  assert.deepEqual(projectPrefix.map(item => item.value), ["timesheet today --project wrap", "timesheet today --project WRAP"])
  assert.deepEqual(spacedProject.map(item => item.value), ["timesheet today --project \"Ice Fog Analytics\""])
  assert.deepEqual(preservedProject.map(item => item.value), ["timesheet today --project \" wrap \""])
  assert.deepEqual(parsedProject, { argv: ["timesheet", "today", "--project", "Ice Fog Analytics"] })
  assert.deepEqual(contextualOptions.map(item => item.value), ["timesheet today --project WRAP --summary", "timesheet today --project WRAP --help"])
  assert.deepEqual(parsedContextualHelp, { help: true })
  assert.deepEqual(invalidInputs, [null, null, null, null, null])
})

test("when log metadata is unchanged, it caches local project names", () => {
  // Arrange
  let reads = 0
  let mtimeMs = 1
  const loader = createProjectTimeProjectNamesLoader({
    stat: () => ({ mtimeMs, size: 10 }),
    read: () => {
      reads += 1
      return JSON.stringify({ format: "omp-project-time/evidence", version: 1, entries: [{ sourceKind: "human_active", project: "wrap" }] })
    },
  })

  // Act
  const initialNames = loader("/tmp/project-time.json")
  const cachedNames = loader("/tmp/project-time.json")
  const readsBeforeChange = reads
  mtimeMs = 2
  const changedNames = loader("/tmp/project-time.json")

  // Assert
  assert.deepEqual(initialNames, ["wrap"])
  assert.deepEqual(cachedNames, ["wrap"])
  assert.equal(readsBeforeChange, 1)
  assert.deepEqual(changedNames, ["wrap"])
  assert.equal(reads, 2)
})

test("when a project is committed to SQLite WAL, completion sees it without restarting", t => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), "worklog-completion-"))
  const logPath = join(directory, "time-log.sqlite")
  const database = new DatabaseSync(logPath)
  t.after(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  })
  database.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE entries (entry_json TEXT NOT NULL)")
  const insert = database.prepare("INSERT INTO entries (entry_json) VALUES (?)")
  insert.run(JSON.stringify({ sourceKind: "human_active", project: "Demo" }))
  const loader = createProjectTimeProjectNamesLoader()
  assert.deepEqual(loader(logPath), ["Demo"])

  // Act
  insert.run(JSON.stringify({ sourceKind: "human_active", project: "New Project" }))
  const projects = loader(logPath)

  // Assert
  assert.deepEqual(projects, ["Demo", "New Project"])
})

test("when parsing quoted timesheet arguments, it preserves project values", () => {
  // Arrange
  const inputs = [
    "timesheet today --project 'Ice Fog Analytics'",
    "timesheet today",
    "timesheet --help",
    "timesheet today --help",
    "today Ice Fog Analytics --task Programming",
    "timesheet",
    "timesheet today --task Programming",
    "timesheet today --project WRAP --task",
    "timesheet today --project WRAP --task Programming",
    "timesheet today --project WRAP --bogus x",
    "timesheet today --project WRAP --project Other",
    "timesheet nonsense --help",
    "timesheet --bogus --help",
    "time-off --help",
    "timesheet today --project 'WRAP",
  ]

  // Act
  const parsedCommand = parseCommandArguments(inputs[0])
  const parsedOmpArguments = inputs.slice(0, -1).map(parseOmpWorklogArguments)
  const unclosedQuote = parseCommandArguments(inputs.at(-1))

  // Assert
  assert.deepEqual(parsedCommand, ["timesheet", "today", "--project", "Ice Fog Analytics"])
  assert.deepEqual(parsedOmpArguments, [
    { argv: ["timesheet", "today", "--project", "Ice Fog Analytics"] },
    { argv: ["timesheet", "today"] },
    { help: true },
    { help: true },
    null, null, null, null, null, null, null, null, null, null,
  ])
  assert.equal(unclosedQuote, null)
})

test("when using timesheet opt-in, it accepts either flag order and rejects ambiguous forms", () => {
  // Arrange
  const forms = [
    "timesheet today --summary --project 'Ice Fog Analytics'",
    "timesheet today --project wrap --summary",
    "usage",
    "usage --help",
    "usage today",
    "timesheet today --summary remote",
    "timesheet today --summary --summary",
    "timesheet today --project --summary",
    "stats today --summary",
    "submit batch.json --summary",
  ]

  // Act
  const parsed = forms.map(parseOmpWorklogArguments)

  // Assert
  assert.deepEqual(parsed, [
    { argv: ["timesheet", "today", "--summary", "--project", "Ice Fog Analytics"] },
    { argv: ["timesheet", "today", "--project", "wrap", "--summary"] },
    { argv: ["usage"] },
    { help: true },
    null, null, null, null, null, null,
  ])
})

async function timesheetSession(t, streamProjectTimeSummary, { blockJournal = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "worklog-timesheet-"))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const stateDirectory = join(directory, "worklog")
  if (blockJournal) writeFileSync(stateDirectory, "not a directory")
  const logPath = join(directory, "evidence.json")
  const startAtMs = new Date(2026, 6, 20, 9).getTime()
  const entries = [
    { project: "wrap", minutes: 30, sourceKind: "human_active", activity: "Verify workflow search", narrative: { text: "Private fixture narrative WRAP-123." } },
    { project: "wrap", minutes: 10, sourceKind: "human_active", activity: "Fix workflow search", narrative: { text: "Fix the query for WRAP-123." } },
    { project: "other", minutes: 15, sourceKind: "human_active", activity: "Unrelated project" },
    { project: "wrap", minutes: 60, sourceKind: "agent_turn", activity: "Agent-only work" },
  ].map(({ minutes, ...entry }, index) => ({
    ...entry,
    id: `evidence-${index}`,
    repositoryId: `repo-${entry.project}`,
    startAtMs: startAtMs + index * 3_600_000,
    endAtMs: startAtMs + index * 3_600_000 + minutes * 60_000,
  }))
  writeFileSync(logPath, JSON.stringify({ format: "omp-project-time/evidence", version: 1, entries }))

  const messages = []
  const widgets = []
  const notifications = []
  const tools = new Map()
  let command
  await ompWorklogExtension({
    zod: { z },
    registerCommand(_name, value) { command = value },
    registerTool(tool) { tools.set(tool.name, tool) },
    sendMessage(message, options) { messages.push({ message, options }) },
  }, {
    projectTimeLogPath: logPath,
    projectTimeMappings: '{"wrap":{"project":"WRAP (YG - SIS)","task":"Programming"}}',
    worklogDataDirectory: stateDirectory,
    streamProjectTimeSummary,
  })

  const model = { provider: "example-provider", id: "example-model" }
  const run = (args, context = {}) => command.handler(args, {
    cwd: directory,
    hasUI: true,
    model,
    modelRegistry: { async getApiKey() { return "private-fixture-key" } },
    ui: {
      notify(message, type) { notifications.push({ message, type }) },
      setWidget(_key, content) { widgets.push(content) },
    },
    ...context,
  })

  return {
    run, messages, widgets, notifications, tools,
    journalPath: join(stateDirectory, "timesheet-summary-usage.jsonl"),
  }
}

test("when running ordinary reports and submission, it never requests timesheet prose", async t => {
  // Arrange
  const provider = t.mock.fn()
  const session = await timesheetSession(t, provider)

  // Act
  await session.run("timesheet 2026-07-20 --project wrap")
  await session.run("timesheet 2026-07-21 --summary")
  await session.run("stats 2026-07-20")
  await session.run("plan 2026-07-20")
  await session.run("submit missing.json --dry-run")
  await session.run("usage")

  // Assert
  assert.equal(provider.mock.callCount(), 0)
  assert.equal(existsSync(session.journalPath), false)
  assert.deepEqual(session.messages[0], {
    message: {
      customType: "omp-worklog-timesheet",
      content: "Timesheet totals (review only)\nDate: 2026-07-20\nProject: wrap\nDuration: 0:40\nHarvest: WRAP (YG - SIS) / Programming",
      display: true,
      attribution: "assistant",
    },
    options: { triggerTurn: false },
  })
  assert.match(session.messages[1].message.content, /No local Project Time evidence found/)
  assert.equal(session.messages.at(-1).message.content, "No timesheet summary attempts recorded.")
})

test("when prose is requested, it scopes the evidence and keeps the same totals", async t => {
  // Arrange
  const provider = t.mock.fn(async () => ({
    content: [{ type: "text", text: "Private fixture narrative WRAP-123.\n- Verified workflow search for WRAP-123.\nSuggested Harvest note: Reviewed and fixed workflow search." }],
    usage: { input: 120, output: 24, cacheRead: 8, cacheWrite: 0 },
  }))
  const session = await timesheetSession(t, provider)

  // Act
  await session.run("timesheet 2026-07-20 --project wrap")
  await session.run("timesheet 2026-07-20 --summary --project wrap")

  // Assert
  assert.equal(provider.mock.callCount(), 1)
  const prompt = provider.mock.calls[0].arguments[1].messages[0].content[0].text
  assert.match(prompt, /Verify workflow search/)
  assert.match(prompt, /WRAP-123/)
  assert.doesNotMatch(prompt, /Unrelated project|Agent-only work/)
  assert.equal(session.messages[1].message.content, session.messages[0].message.content)
  assert.deepEqual(session.widgets.slice(1), [
    ["Generating work summary…"],
    [
      "AI-generated work summary (review before use)",
      "- Verified workflow search for WRAP-123.",
      "Suggested Harvest note (review before use): Reviewed and fixed workflow search.",
    ],
  ])
})

test("when retrying a failed summary, it reports each attempt once without storing private content", async t => {
  // Arrange
  const provider = t.mock.fn(async () => { throw new Error("Private credential diagnostic") })
  provider.mock.mockImplementationOnce(async () => ({
    stopReason: "error",
    content: [{ type: "text", text: "Private partial reply" }],
    usage: { input: 123, output: 4, cacheRead: 8, privatePayload: "Private tool payload" },
  }), 0)
  provider.mock.mockImplementationOnce(async (_model, _context, { onDiscardedAttempt }) => {
    onDiscardedAttempt({
      content: [{ type: "text", text: "Private discarded reply" }],
      usage: { input: 124, output: 0, cacheRead: 4, cacheWrite: 0 },
    }, "empty-completion")
    return {
      content: [{ type: "text", text: "Reviewed workflow search." }],
      usage: { input: 125, output: 10, cacheRead: 0, cacheWrite: 0 },
    }
  }, 1)
  provider.mock.mockImplementationOnce(async () => ({
    content: [{ type: "text", text: "Reviewed workflow search." }],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
  }), 2)
  const session = await timesheetSession(t, provider)

  // Act
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await session.run("timesheet 2026-07-20 --project wrap --summary", { hasUI: false })
  }
  const journal = readFileSync(session.journalPath, "utf8")
  await session.run("usage")
  const tool = await session.tools.get("omp_worklog_report_summary_usage").execute()

  // Assert
  assert.equal(provider.mock.callCount(), 4)
  assert.equal(statSync(session.journalPath).mode & 0o777, 0o600)
  assert.doesNotMatch(journal, /Private|private-fixture-key|Reviewed workflow search|evidence-0|WRAP-123/)
  assert.doesNotMatch(session.messages[1].message.content, /Private partial reply/)
  assert.equal(session.messages[1].message.content, "AI-generated work summary unavailable (review before use).")
  assert.equal(session.messages.at(-1).message.content, [
    "Timesheet summary usage (reported tokens, one row per attempt)",
    "timesheet-summary example-provider/example-model (failed): input 123, output 4, cache read 8, cache write unknown",
    "timesheet-summary example-provider/example-model (empty): input 124, output 0, cache read 4, cache write 0",
    "timesheet-summary example-provider/example-model (completed): input 125, output 10, cache read 0, cache write 0",
    "timesheet-summary example-provider/example-model (completed): input unknown, output unknown, cache read unknown, cache write unknown",
    "timesheet-summary example-provider/example-model (failed): input unknown, output unknown, cache read unknown, cache write unknown",
  ].join("\n"))
  assert.equal(tool.content[0].text, session.messages.at(-1).message.content)
  assert.equal(readFileSync(session.journalPath, "utf8"), journal)
})

test("when no model is available, it keeps totals without logging a model attempt", async t => {
  // Arrange
  const session = await timesheetSession(t, t.mock.fn())

  // Act
  await session.run("timesheet 2026-07-20 --project wrap --summary", { model: undefined })

  // Assert
  assert.match(session.messages[0].message.content, /Duration: 0:40/)
  assert.deepEqual(session.widgets, [["AI-generated work summary unavailable (review before use)."]])
  assert.equal(existsSync(session.journalPath), false)
})

test("when the usage journal cannot be written, it still displays the requested prose", async t => {
  // Arrange
  const session = await timesheetSession(t, async () => ({
    content: [{ type: "text", text: "Verified workflow search." }],
    usage: { input: 120, output: 8 },
  }), { blockJournal: true })

  // Act
  await session.run("timesheet 2026-07-20 --project wrap --summary")
  await session.run("timesheet 2026-07-20 --project wrap")

  // Assert
  assert.match(session.widgets[1].join("\n"), /Verified workflow search/)
  assert.equal(session.widgets.at(-1), undefined)
  assert.deepEqual(session.notifications, [{ message: "Could not record timesheet summary token usage.", type: "warning" }])
  assert.equal(session.messages[1].message.content, session.messages[0].message.content)
})

test("when host settings resolve, the timesheet uses the persisted destination", async t => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), "worklog-settings-"))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const logPath = join(directory, "evidence.json")
  const startAtMs = new Date(2026, 9, 19, 9).getTime()
  writeFileSync(logPath, JSON.stringify({
    format: "omp-project-time/evidence",
    version: 1,
    entries: [{ project: "Demo", sourceKind: "human_active", startAtMs, endAtMs: startAtMs + 60_000 }],
  }))
  const messages = []
  let command

  // Act
  await ompWorklogExtension({
    cwd: directory,
    zod: { z },
    registerTool() {},
    registerCommand(_name, definition) { command = definition },
    sendMessage(message) { messages.push(message) },
  }, {
    projectTimeLogPath: logPath,
    loadPluginSettings: async () => ({
      projectTimeMappings: '{"Demo":{"project":"Internal","task":"Development"}}',
    }),
  })
  await command.handler("timesheet 2026-10-19", { ui: { notify: message => assert.fail(message) } })

  // Assert
  assert.equal(messages[0].content, "Timesheet totals (review only)\nDate: 2026-10-19\nProject: Demo\nDuration: 0:01\nHarvest: Internal / Development")
})

test("when factory options override host settings, the timesheet uses the explicit destination", async t => {
  // Arrange
  const directory = mkdtempSync(join(tmpdir(), "worklog-settings-"))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const logPath = join(directory, "evidence.json")
  const startAtMs = new Date(2026, 9, 19, 9).getTime()
  writeFileSync(logPath, JSON.stringify({
    format: "omp-project-time/evidence",
    version: 1,
    entries: [{ project: "Demo", sourceKind: "human_active", startAtMs, endAtMs: startAtMs + 60_000 }],
  }))
  const messages = []
  let command

  // Act
  await ompWorklogExtension({
    cwd: directory,
    zod: { z },
    registerTool() {},
    registerCommand(_name, definition) { command = definition },
    sendMessage(message) { messages.push(message) },
  }, {
    projectTimeLogPath: logPath,
    projectTimeMappings: '{"Demo":{"project":"Explicit Destination","task":"Review"}}',
    loadPluginSettings: async () => ({
      projectTimeMappings: '{"Demo":{"project":"Internal","task":"Development"}}',
    }),
  })
  await command.handler("timesheet 2026-10-19", { ui: { notify: message => assert.fail(message) } })

  // Assert
  assert.equal(messages[0].content, "Timesheet totals (review only)\nDate: 2026-10-19\nProject: Demo\nDuration: 0:01\nHarvest: Explicit Destination / Review")
})
