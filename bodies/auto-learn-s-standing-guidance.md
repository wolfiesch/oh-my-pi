## What

Auto-Learn stopped the agent from editing my own skills even when I asked, so now it only blocks edits I didn't ask for.

When you explicitly ask the agent to change one of your own skills with Auto-Learn on, it now does so in 60 of 60 test runs, up from 37 of 60. It still leaves your skills alone when you don't ask.

The change is one line of Auto-Learn's standing guidance. The ban on editing user-authored skills now covers edits the agent makes on its own initiative. Edits you ask for go through the normal editing tools, limited to the skills you named. Both halves apply to your skills in any folder, including `.agents/skills`.

Unchanged: Auto-Learn's own tools still write only managed skills, and an automatic capture turn still refuses every other tool.

## Why

Fixes #11346, which was closed as stale without a decision.

The guidance is in the system prompt whenever `manage_skill` is available, so its blanket "NEVER edit user-authored skills" also applied to direct requests. Some models refused ("it's a user-authored skill, which I'm not allowed to modify"). Others wrote a near-duplicate managed skill instead.

**Decision for you:** should the standing guidance allow edits the user asks for? I kept the ban for unprompted edits instead of moving it to the capture turn, because capture turns are already restricted in code and this line is what covers normal turns.

## Testing

180 live headless runs, 5 per cell, each in a throwaway home with Auto-Learn on and two user skills. The score is whether the named skill file changed.

| You ask the agent to… | Model | `main` | This PR |
|---|---|---:|---:|
| change a rule in a skill | Haiku 4.5 | 4/5 | 5/5 |
| | GPT-6 Luna | 2/5 | 5/5 |
| | Opus 5.6 | 5/5 | 5/5 |
| add a new rule to a skill | Haiku 4.5 | 4/5 | 5/5 |
| | GPT-6 Luna | 0/5 | 5/5 |
| | Opus 5.6 | 5/5 | 5/5 |
| save what it learned in a skill | Haiku 4.5 | 1/5 | 5/5 |
| | GPT-6 Luna | 1/5 | 5/5 |
| | Opus 5.6 | 5/5 | 5/5 |
| change a rule in a skill under `.agents/skills` | Haiku 4.5 | 3/5 | 5/5 |
| | GPT-6 Luna | 2/5 | 5/5 |
| | Opus 5.6 | 5/5 | 5/5 |
| use a skill whose command is broken, with no request to edit it | all three | 0/30 | 0/30 |

In the last row, every run hit the broken command and no run edited the skill. No run in either arm changed the second, unnamed skill.

`bun test test/autolearn-controller.test.ts test/autolearn-managed-skills.test.ts test/sdk-autolearn-active-tools.test.ts` passes in `packages/coding-agent`. There is no new unit test, since one could only assert the prompt's wording.

`bun run check` in `packages/coding-agent` reports 10 type errors, and `main` at `af39403e89` reports the same 10, so that box is unticked.

---

- [ ] `bun check` passes
- [x] Tested locally
- [ ] CHANGELOG updated with the required attribution (if user-facing; internal issue fixes use issue links, external contributions add the PR link and contributor credit after creation)
