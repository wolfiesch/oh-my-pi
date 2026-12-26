# Our oh-my-pi PR queue

Rendered by `pr-queue` from `queue.json` with every write; last write 2026-12-26 05:02Z. Read-only: change the queue through `pr-queue` alone.

**Opening:** not paused
**Ready budget:** 0 of 8 ready events used in the hour before the last plan, 8 left (plan of 2026-12-25 06:05Z on host-000a96; groups below are from it, states from the manifest)
**Counts:** openable now 0, conflict-held 1, stacked 0, held 0, open PRs 18, queued since the last plan 1; merged 12, closed 4

## Openable now (0)

none

## Conflict-held (1)

| id | title | area | priority | age | blocked by | branch |
|---|---|---|---|---|---|---|
| history-strict-query-options | feat(coding-agent): reject unknown and repeated history:// query options | other |  | 15d | [#24187](https://github.com/can1357/oh-my-pi/pull/24187), main | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/history-strict-query-options) |

## Stacked (0)

none

## Held (0)

none

## Open PRs (18)

| PR | id | title | area | rank | open | plan | branch |
|---|---|---|---|---|---|---|---|
| [#22973](https://github.com/can1357/oh-my-pi/pull/22973) | lazy-native-folds | fix(coding-agent,tui): defer hidden tool bodies and shell visualizations in Tern | other | P2 | 10d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/lazy-native-folds) |
| [#22991](https://github.com/can1357/oh-my-pi/pull/22991) | native-step-groups | feat(coding-agent): group tool calls into collapsible steps in Tern | other | P2 | 10d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/native-step-groups) |
| [#23033](https://github.com/can1357/oh-my-pi/pull/23033) | rewind-block-lifetime | fix(coding-agent): release discarded transcript rows after rewind | other | P1 | 10d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/rewind-block-lifetime) |
| [#23095](https://github.com/can1357/oh-my-pi/pull/23095) | cold-history-readers | fix(coding-agent): keep compacted history offloaded during read-only session scans | other | P1 | 10d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/cold-history-readers) |
| [#23261](https://github.com/can1357/oh-my-pi/pull/23261) | prewalk-threshold | feat(coding-agent): added prewalk.autoThreshold to set auto-prewalk's judge bar | other | P2 | 8d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/prewalk-threshold) |
| [#23300](https://github.com/can1357/oh-my-pi/pull/23300) | composer-ghost-exposure | fix(coding-agent,tui): count displayed composer previews and mark clipped suggestions | composer | P1 | 8d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/composer-ghost-exposure) |
| [#23314](https://github.com/can1357/oh-my-pi/pull/23314) | prediction-turn-stats | feat(coding-agent,stats): report composer prediction acceptance by turn and alternative | composer | P2 | 8d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/prediction-turn-stats) |
| [#23313](https://github.com/can1357/oh-my-pi/pull/23313) | prediction-prefix-case | fix(coding-agent): keep typed capitalization when accepting composer predictions | composer | P2 | 8d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/prediction-prefix-case) |
| [#23342](https://github.com/can1357/oh-my-pi/pull/23342) | prediction-cycle | feat(coding-agent,tui): preview matching composer predictions before insertion | composer | P2 | 7d | draft | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/prediction-cycle) |
| [#23482](https://github.com/can1357/oh-my-pi/pull/23482) | composer-prediction-choices-vanish-when | fix(coding-agent): kept composer predictions through turns the user did not start | coding-agent | P2 | 6d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/composer-prediction-choices-vanish-when) |
| [#23855](https://github.com/can1357/oh-my-pi/pull/23855) | xlsx-cell-columns | fix(coding-agent): kept xlsx values under their column when a row has blank cells | other | P2 | 4d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/xlsx-cell-columns) |
| [#24030](https://github.com/can1357/oh-my-pi/pull/24030) | composer-prediction-model | feat(coding-agent): allow a separate model for composer predictions | other | P2 | 2d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/composer-prediction-model) |
| [#24069](https://github.com/can1357/oh-my-pi/pull/24069) | run-watch-pending-jobs | fix(coding-agent): wait for unfinished jobs of a passed run | other | P1 | 2d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/run-watch-pending-jobs) |
| [#24077](https://github.com/can1357/oh-my-pi/pull/24077) | checkpoint-rewind-vibe | fix(coding-agent): stop asking for a rewind vibe mode cannot run | other | P0 | 2d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/checkpoint-rewind-vibe) |
| [#24173](https://github.com/can1357/oh-my-pi/pull/24173) | lease-reenroll-async | fix(coding-agent): stopped idle sessions freezing while the daemon restarts | other | P1 | 1d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/lease-reenroll-async) |
| [#24187](https://github.com/can1357/oh-my-pi/pull/24187) | history-rejects-a-dash-turn | fix(coding-agent): accept a dash in history and session turn ranges | other | P1 | 1d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/history-rejects-a-dash-turn) |
| [#24198](https://github.com/can1357/oh-my-pi/pull/24198) | tern-session-link-chip | feat(coding-agent): show pasted Tern session links as chips | composer | P2 | 1d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/tern-session-link-chip) |
| [#24283](https://github.com/can1357/oh-my-pi/pull/24283) | isolated-handlers | feat(coding-agent): run a tool_call handler in its own process with pi.onIsolated | coding-agent | P3 | 1d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/isolated-handlers) |

## Queued since the last plan (1)

| id | title | area | priority | age | branch |
|---|---|---|---|---|---|
| auto-learn-s-standing-guidance | fix(coding-agent): let the agent edit your own skills when you ask, with Auto-Learn on | other | P2 | 0h | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/auto-learn-s-standing-guidance) |
