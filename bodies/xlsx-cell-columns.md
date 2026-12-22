## What

When omp reads an Excel file with blank cells it puts numbers under the wrong column, and it puts PowerPoint speaker notes on the wrong slide. It matters because I use omp for office files and need to trust the numbers.

This PR fixes the Excel half. A row with a blank cell now keeps its later values under their own headers. The same row of a sample workbook, whose second column is blank:

| | (blank) | Q1 | Q2 | Q3 | Q4 |
| --- | --- | --- | --- | --- | --- |
| Before | 2754 | 3267 | 4158 | 4806 | |
| After | | 2754 | 3267 | 4158 | 4806 |

It applies wherever omp turns a workbook into text: `read`, `@file` mentions, files passed on the command line, and fetched URLs.

## Why

Excel files usually leave blank cells out and give each stored cell an address such as `C5`. The converter ignored the address and filled columns in the order cells appeared, so every value after a gap moved left. The model then gets a table that looks valid but has Q1 revenue under no header and Q2 revenue under Q1.

- **Columns that are blank in every row are still not printed**, as before. Printing them would let one stray cell in column XFD widen every row to 16,384 columns.
- **Very sparse sheets switch to labeled values** (`A: 0`, `AA: 27`) when alignment would add more than a million blank cells. Without that limit, a sheet with one cell per row on a diagonal could expand to hundreds of megabytes.
- **No value is dropped** when an address is missing, malformed or repeated: the cell takes the next free column.

**Review first:** the row loop in `XlsxConverter.convert` (`packages/coding-agent/src/markit/converters/xlsx.ts`).

## Testing

- `bun test packages/coding-agent/test/xlsx-converter.test.ts`: the new cases fail with the source change reverted and pass with it. They cover gaps, multi-letter columns, lowercase and absolute addresses, out-of-order, repeated and malformed addresses, and a very sparse sheet.
- Ran `omp read` from this branch on the sample workbook to produce the After row.
- `bun run check` in `packages/coding-agent` passes on Bun 1.5.0.

---

- [ ] `bun check` passes
- [x] Tested locally
- [x] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
