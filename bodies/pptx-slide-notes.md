## What

When omp reads an Excel file with blank cells it puts numbers under the wrong column, and it puts PowerPoint speaker notes on the wrong slide. It matters because I use omp for office files and need to trust the numbers.

This PR fixes the PowerPoint half. Speaker notes now appear under the slide they belong to. In a sample five-slide deck where slides 1 and 5 have no notes:

| Slide | Notes shown before | Notes shown after |
| --- | --- | --- |
| 1 | slide 2's | none |
| 2 | slide 3's | its own |
| 3 | slide 4's | its own |
| 4 | none | its own |

It applies wherever omp turns a deck into text: `read`, `@file` mentions, files passed on the command line, and fetched URLs.

## Why

The converter assumed slide N's notes were stored in `notesSlideN.xml`. PowerPoint numbers notes files separately, so one slide without notes shifts every later note. Each slide file already links to its own notes, and the converter now follows that link.

- **There is no fallback to the old numbering.** A deck without the link would get a guess, and a wrong note is worse than a missing one.
- `readRelationships` now returns each link's kind along with its target, because the notes link is found by kind. Its callers in the PowerPoint and Excel converters are updated.

**Review first:** the notes lookup in `PptxConverter.convert` (`packages/coding-agent/src/markit/converters/pptx.ts`).

## Testing

- `bun test packages/coding-agent/test/pptx-converter.test.ts` fails with the source change reverted and passes with it. The test deck now stores slide 2's notes as `notesSlide1.xml`.
- Ran `omp read` from this branch on the sample deck and compared each note with the deck's own links.
- `bun run check` in `packages/coding-agent` passes on Bun 1.5.0.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
