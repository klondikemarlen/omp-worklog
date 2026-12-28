import assert from "node:assert/strict"
import test from "node:test"

import { reviewDailyWorklog } from "../daily-review.js"

function makeEntry(overrides = {}) {
  return {
    id: "entry-1",
    spentDate: "2026-10-18",
    localProject: "Demo",
    project: "Internal",
    task: "Development",
    candidateMilliseconds: 3_661_234,
    milliseconds: 3_661_234,
    humanActiveMilliseconds: 1_200_000,
    agentTurnMilliseconds: 2_400_000,
    notes: "Reviewed progress",
    reviewed: false,
    reviewReasons: ["progress_and_user_blockers_require_review"],
    ...overrides,
  }
}

function makeBatch(entries = [makeEntry()]) {
  return { format: "omp-worklog/review-batch", version: 1, from: "2026-10-18", to: "2026-10-18", approved: false, entries }
}

function createUI(selections, forms = []) {
  const observed = { selectors: [] }
  return {
    observed,
    ui: {
      select: async (title, options) => {
        observed.selectors.push({ title, options })
        assert.ok(selections.length > 0, "the scenario must account for every selector")
        return selections.shift()
      },
      formDialog: async () => {
        assert.ok(forms.length > 0, "the scenario must account for every form")
        return forms.shift()
      },
      notify: () => {},
    },
  }
}

function projectRow(index = 0) {
  return `1. Demo — ${index ? "reviewed" : "unreviewed"} — 1:01:01.234`
}

function submittedEntry(overrides = {}) {
  return { data: {
    duration: "1:01:01.234",
    adjustmentReason: "",
    project: "Internal",
    task: "Development",
    notes: "Reviewed progress",
    ...overrides,
  } }
}

test("when an entire edited entry is valid, its correction and destination are saved together before review", async () => {
  // Arrange
  const batch = makeBatch()
  const { ui } = createUI([
    projectRow(), "Edit entry", "Mark reviewed", "Submit to Harvest",
  ], [submittedEntry({
    duration: "1:02:01.234",
    adjustmentReason: "Worked beyond tracked sessions",
    project: "  Corrected destination\n",
    task: " Analysis ",
    notes: "Reviewed the interval\nConfirmed the destination",
  })])
  const savedEntries = []

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, draft => savedEntries.push({ ...draft.entries[0] }))

  // Assert
  assert.equal(outcome.action, "submit")
  assert.deepEqual(savedEntries, [
    makeEntry({
      milliseconds: 3_721_234,
      adjustmentReason: "Worked beyond tracked sessions",
      project: "Corrected destination",
      task: "Analysis",
      notes: "Reviewed the interval\nConfirmed the destination",
      reviewed: false,
    }),
    batch.entries[0],
  ])
  assert.equal(batch.entries[0].reviewed, true)
  assert.equal(batch.approved, false)
})

test("when an adjustment reason changes, a reviewed correction must be reviewed again", async () => {
  // Arrange
  const batch = makeBatch([makeEntry({
    milliseconds: 3_721_234,
    adjustmentReason: "Initial correction reason",
    reviewed: true,
  })])
  batch.approved = true
  const { ui } = createUI([
    "1. Demo — reviewed — human correction — 1:02:01.234",
    "Edit entry",
    "Back",
    "Submit to Harvest",
    "1. Demo — unreviewed — human correction — 1:02:01.234",
    "Mark reviewed",
    "Submit to Harvest",
  ], [submittedEntry({ duration: "1:02:01.234", adjustmentReason: "Corrected explanation" })])
  const savedReviewStates = []

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, draft => {
    savedReviewStates.push(draft.entries[0].reviewed)
  })

  // Assert
  assert.equal(outcome.action, "submit")
  assert.equal(batch.entries[0].adjustmentReason, "Corrected explanation")
  assert.deepEqual(savedReviewStates, [false, true])
  assert.equal(batch.approved, false)
})

test("when an edited entry is cancelled, review state and pending approval stay unchanged", async () => {
  // Arrange
  const entry = makeEntry({ reviewed: true })
  const batch = makeBatch([{ ...entry }])
  batch.approved = true
  const { ui } = createUI([projectRow(1), "Edit entry", "Back", "Save and close"], [undefined])

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, () => assert.fail("Cancellation must not persist an edit"))

  // Assert
  assert.equal(outcome.action, "save")
  assert.deepEqual(batch.entries[0], entry)
  assert.equal(batch.approved, true)
})

for (const [invalidField, invalidChanges] of [
  ["nonpositive duration", { duration: "0:00" }],
  ["invalid duration syntax", { duration: "1:60" }],
  ["missing adjustment reason", { duration: "1:02" }],
  ["blank destination project", { project: " " }],
  ["blank destination task", { task: " " }],
  ["blank factual note", { notes: "\n" }],
]) {
  test(`when a form has ${invalidField}, cancelling the retry leaves the entire draft unchanged`, async () => {
    // Arrange
    const entry = makeEntry({ reviewed: true })
    const batch = makeBatch([{ ...entry }])
    batch.approved = true
    const { ui } = createUI([projectRow(1), "Edit entry", "Back", "Save and close"], [
      submittedEntry({ project: "Changed project", task: "Changed task", notes: "Changed note", ...invalidChanges }),
      undefined,
    ])

    // Act
    await reviewDailyWorklog(batch, ui, () => assert.fail("An invalid form must not persist any fields"))

    // Assert
    assert.deepEqual(batch.entries[0], entry)
    assert.equal(batch.approved, true)
  })
}

test("when a ready entry is submitted, the explicit action returns the reviewed batch", async () => {
  // Arrange
  const batch = makeBatch([makeEntry({ reviewed: true })])
  const { ui } = createUI(["Submit to Harvest"])

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, () => assert.fail("No draft edits occurred"))

  // Assert
  assert.deepEqual(outcome, { action: "submit", batch })
  assert.equal(batch.approved, false)
})

test("when an entry is excluded, it is removed from the retained batch", async () => {
  // Arrange
  const batch = makeBatch([makeEntry(), makeEntry({ id: "entry-2", localProject: "Other", reviewed: true })])
  const { ui } = createUI([
    "1. Demo — unreviewed — 1:01:01.234",
    "Exclude entry",
    "Submit to Harvest",
  ])

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, () => {})

  // Assert
  assert.equal(outcome.action, "submit")
  assert.deepEqual(batch.entries.map(entry => entry.localProject), ["Other"])
})

test("when review closes after an edit, it saves the draft without approval", async () => {
  // Arrange
  const batch = makeBatch([makeEntry({ reviewed: true })])
  const { ui } = createUI([projectRow(1), "Edit entry", undefined, undefined], [submittedEntry({ notes: "Saved factual note" })])
  let saveCount = 0

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, () => { saveCount += 1 })

  // Assert
  assert.equal(outcome.action, "save")
  assert.equal(outcome.batch, batch)
  assert.equal(batch.entries[0].notes, "Saved factual note")
  assert.equal(batch.entries[0].reviewed, false)
  assert.equal(batch.approved, false)
  assert.equal(saveCount, 1)
})

test("when duration is edited, exact millisecond values are accepted through candidate time", async () => {
  // Arrange
  const batch = makeBatch([makeEntry({ milliseconds: 1 })])
  const { ui } = createUI([
    "1. Demo — unreviewed — 0:00:00.001",
    "Edit entry",
    "Edit entry",
    "Mark reviewed",
    "Submit to Harvest",
  ], [submittedEntry({ duration: "0:00:00.001" }), submittedEntry()])
  const savedDurations = []

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, draft => savedDurations.push(draft.entries[0].milliseconds))

  // Assert
  assert.equal(outcome.action, "submit")
  assert.deepEqual(savedDurations, [1, 3_661_234, 3_661_234])
  assert.equal(batch.entries[0].milliseconds, 3_661_234)
})

test("when the batch is empty, submission is unavailable", async () => {
  // Arrange
  const batch = makeBatch([])
  const { ui, observed } = createUI(["Save and close"])

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, () => assert.fail("No draft changes occurred"))

  // Assert
  assert.equal(outcome.batch, batch)
  assert.equal(observed.selectors[0].options.some(option => option.label === "Submit to Harvest"), false)
})

test("when correction provenance is malformed, a ready entry cannot submit", async () => {
  // Arrange
  const batch = makeBatch([makeEntry({ reviewed: true, adjustmentReason: null })])
  const { ui } = createUI(["Submit to Harvest", "Save and close"])

  // Act
  const outcome = await reviewDailyWorklog(batch, ui, () => assert.fail("No entry was edited"))

  // Assert
  assert.equal(outcome.action, "save")
})
