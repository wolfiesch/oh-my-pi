# Our oh-my-pi PR queue

Rendered by `pr-queue` from `queue.json` with every write; last write 2027-01-02 02:47Z. Read-only: change the queue through `pr-queue` alone.

**Opening:** not paused
**Ready budget:** 0 of 8 ready events used in the hour before the last plan, 8 left (plan of 2027-01-02 02:40Z on host-000a96; groups below are from it, states from the manifest)
**Counts:** openable now 0, conflict-held 1, stacked 0, held 0, open PRs 24, queued since the last plan 1; merged 15, closed 7

## Openable now (0)

none

## Conflict-held (1)

| id | title | area | priority | age | blocked by | branch |
|---|---|---|---|---|---|---|
| history-strict-query-options | feat(coding-agent): reject unknown and repeated history:// query options | other |  | 22d | [#24187](https://github.com/can1357/oh-my-pi/pull/24187), main | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/history-strict-query-options) |

## Stacked (0)

none

## Held (0)

none

## Open PRs (24)

| PR | id | title | area | rank | open | plan | branch |
|---|---|---|---|---|---|---|---|
| [#22973](https://github.com/can1357/oh-my-pi/pull/22973) | lazy-native-folds | fix(coding-agent,tui): defer hidden tool bodies and shell visualizations in Tern | other | P2 | 17d | rebase | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/lazy-native-folds) |
| [#22991](https://github.com/can1357/oh-my-pi/pull/22991) | native-step-groups | feat(coding-agent): group tool calls into collapsible steps in Tern | other | P2 | 17d | requeue | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/native-step-groups) |
| [#23033](https://github.com/can1357/oh-my-pi/pull/23033) | rewind-block-lifetime | fix(coding-agent): release discarded transcript rows after rewind | other | P1 | 17d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/rewind-block-lifetime) |
| [#23095](https://github.com/can1357/oh-my-pi/pull/23095) | cold-history-readers | fix(coding-agent): keep compacted history offloaded during read-only session scans | other | P1 | 16d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/cold-history-readers) |
| [#23300](https://github.com/can1357/oh-my-pi/pull/23300) | composer-ghost-exposure | fix(coding-agent,tui): count displayed composer previews and mark clipped suggestions | composer | P1 | 15d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/composer-ghost-exposure) |
| [#23314](https://github.com/can1357/oh-my-pi/pull/23314) | prediction-turn-stats | feat(coding-agent,stats): report composer prediction acceptance by turn and alternative | composer | P2 | 14d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/prediction-turn-stats) |
| [#23313](https://github.com/can1357/oh-my-pi/pull/23313) | prediction-prefix-case | fix(coding-agent): keep typed capitalization when accepting composer predictions | composer | P2 | 14d | keep; rebases after #24715 merges | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/prediction-prefix-case) |
| [#23482](https://github.com/can1357/oh-my-pi/pull/23482) | composer-prediction-choices-vanish-when | fix(coding-agent): kept composer predictions through turns the user did not start | coding-agent | P2 | 13d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/composer-prediction-choices-vanish-when) |
| [#23855](https://github.com/can1357/oh-my-pi/pull/23855) | xlsx-cell-columns | fix(coding-agent): kept xlsx values under their column when a row has blank cells | other | P2 | 10d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/xlsx-cell-columns) |
| [#24030](https://github.com/can1357/oh-my-pi/pull/24030) | composer-prediction-model | feat(coding-agent): allow a separate model for composer predictions | other | P2 | 9d | rebase | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/composer-prediction-model) |
| [#24069](https://github.com/can1357/oh-my-pi/pull/24069) | run-watch-pending-jobs | fix(coding-agent): wait for unfinished jobs of a passed run | other | P1 | 9d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/run-watch-pending-jobs) |
| [#24187](https://github.com/can1357/oh-my-pi/pull/24187) | history-rejects-a-dash-turn | fix(coding-agent): accept a dash in history and session turn ranges | other | P1 | 8d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/history-rejects-a-dash-turn) |
| [#24198](https://github.com/can1357/oh-my-pi/pull/24198) | tern-session-link-chip | feat(coding-agent): show pasted Tern session links as chips | composer | P2 | 8d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/tern-session-link-chip) |
| [#24490](https://github.com/can1357/oh-my-pi/pull/24490) | auto-learn-s-standing-guidance | fix(coding-agent): let the agent edit your own skills when you ask, with Auto-Learn on | other | P2 | 6d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/auto-learn-s-standing-guidance) |
| [#24525](https://github.com/can1357/oh-my-pi/pull/24525) | mnemopi-exclude-directories | feat(coding-agent): skip Mnemopi in excluded working directories | memory | P2 | 6d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/mnemopi-exclude-directories) |
| [#24604](https://github.com/can1357/oh-my-pi/pull/24604) | open-ended-verification | fix(coding-agent): distinguish a starting point from a stopping point on continued work | other | P2 | 5d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/open-ended-verification) |
| [#24616](https://github.com/can1357/oh-my-pi/pull/24616) | fixed-prompt-compaction | fix(coding-agent): skip futile mid-turn compaction when the fixed prompt leaves no room | other | P1 | 5d | rebase | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/fixed-prompt-compaction) |
| [#24617](https://github.com/can1357/oh-my-pi/pull/24617) | source-launcher-restart | fix(coding-agent): restart source sessions through the launcher they started from | other | P3 | 5d | draft | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/source-launcher-restart) |
| [#24627](https://github.com/can1357/oh-my-pi/pull/24627) | chromium-path-headed | fix(coding-agent): keep explicit headless Chromium launches windowless | browser | P1 | 5d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/chromium-path-headed) |
| [#24701](https://github.com/can1357/oh-my-pi/pull/24701) | model-mention-icons | feat(coding-agent,wire): show model logos on mentions in Tern | other | P2 | 4d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/model-mention-icons) |
| [#24715](https://github.com/can1357/oh-my-pi/pull/24715) | prediction-model-mentions | fix(coding-agent): recognize model mentions in accepted composer predictions | other | P1 | 4d | keep; opened over P2 #23313 | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/prediction-model-mentions) |
| [#24765](https://github.com/can1357/oh-my-pi/pull/24765) | session-reload | feat(coding-agent): reload running sessions without switching terminals | other | P2 | 4d | rebase | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/session-reload) |
| [#24808](https://github.com/can1357/oh-my-pi/pull/24808) | aside-image-receipt | fix(coding-agent): show how many images an aside passed to the agent | tui | P1 | 4d | rebase | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/aside-image-receipt) |
| [#25299](https://github.com/can1357/oh-my-pi/pull/25299) | inline-mp4 | feat(coding-agent): play local videos inline in Tern replies | tui | P2 | 1d | keep | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/inline-mp4) |

## Queued since the last plan (1)

| id | title | area | priority | age | branch |
|---|---|---|---|---|---|
| browse-follow-ups | feat(coding-agent): browse follow-up suggestions before inserting one | other | P2 | 0h | [compare](https://github.com/can1357/oh-my-pi/compare/main...wolfiesch:oh-my-pi:wolfiesch/browse-follow-ups) |
