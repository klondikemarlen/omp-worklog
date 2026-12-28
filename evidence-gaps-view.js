import { EVIDENCE_GAP_TITLE, evidenceGapLines } from "./evidence-gaps.js"

export async function showEvidenceGaps(context, args, logPath) {
  // Native custom views stay local; select/editor dialogs can be mirrored to Collab guests.
  if (!context.hasUI || !context.ui?.composer || typeof context.ui.custom !== "function") {
    throw new Error("Evidence gaps need the interactive OMP terminal. Use omp-worklog-gaps from a local shell otherwise.")
  }

  const lines = evidenceGapLines(args, logPath)
  await context.ui.custom((ui, theme, _keybindings, done) => {
    let first = 0
    let pageSize = 1
    let visibleLines = lines
    let previousWidth
    return {
      render(width) {
        if (width !== previousWidth) {
          visibleLines = lines.flatMap(line => wrapLine(line, width))
          previousWidth = width
        }
        pageSize = Math.max(1, Math.min(16, ui.size().rows - 8))
        first = Math.min(first, Math.max(0, visibleLines.length - pageSize))
        const last = Math.min(visibleLines.length, first + pageSize)
        return [
          theme.bold(EVIDENCE_GAP_TITLE),
          ...visibleLines.slice(first, last),
          `${first + 1}–${last}/${visibleLines.length} · ↑/↓ scroll · Esc close`,
        ]
      },
      handleInput(key) {
        if (["\x1b", "q", "\r"].includes(key)) {
          done()
          return
        }
        if (key === "\x1b[B" || key === "j") first += 1
        if (key === "\x1b[A" || key === "k") first = Math.max(0, first - 1)
        if (key === "\x1b[6~") first += pageSize
        if (key === "\x1b[5~") first = Math.max(0, first - pageSize)
        ui.requestRender()
      },
    }
  })
}

function wrapLine(line, width) {
  if (Bun.stringWidth(line) <= width) return [line]

  const rows = []
  let start = 0
  let end = 0
  let size = 0
  for (const character of line) {
    const characterWidth = Bun.stringWidth(character)
    if (size + characterWidth > width && end > start) {
      rows.push(line.slice(start, end))
      start = end
      size = 0
    }
    end += character.length
    size += characterWidth
  }
  rows.push(line.slice(start))
  return rows
}
