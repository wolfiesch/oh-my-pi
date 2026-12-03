# wait

> Block until the next background result, peer message, or steering interrupt when there is no other work to do.

## Source

- Entry: `packages/coding-agent/src/tools/wait.ts`
- Model-facing prompt: `packages/coding-agent/src/prompts/tools/wait.md`
- Job delivery: `packages/coding-agent/src/async/job-manager.ts`

## Input and availability

`wait` has no arguments. It is an essential, read-approved, interruptible tool available when async jobs, peer messaging, or supervised services are enabled; it does not select a particular peer or job.

## Behavior

- Returns on the first settled caller-owned job or incoming peer message. Job results delivered by this call are consumed so no duplicate async-result follows.
- Each settled job's `Delivery:` line distinguishes four cases: already consumed by an earlier call; delivered by this call (the job was not settled when the call began); handed over by this snapshot, which superseded the job's queued completion push so no duplicate result follows; and a genuinely late result, which keeps the "not auto-delivered" wording and adds how long before the call it had finished. Entry state comes from `settledJobIds()` (membership, not a timestamp comparison), and `JobSnapshot.settledAtMs` carries the finish time.
- A steering/tool interrupt returns `Wait interrupted by message.` with `details.interrupted=true`; other aborts propagate. Handle the incoming notice before calling `wait` again.
- There is no caller-selectable timeout; the `wait.idleTimeout` setting picks the idle windows of job and service waits (below is its default, `ladder`). A duration such as `30m` replaces the ladder with that one window for every idle job or service wait, the interactive session's included; the elapsed line and, from the second back-to-back idle wait on, the `<system-notice>` work as described below. `none` gives job and service waits no window: they return only once an owned job settles or service finishes, a direct message arrives, or steering or an abort ends the call. Reply and parent waits keep the ladder in every mode. Under `ladder`, a wait with nothing new returns a still-running snapshot (`useless`) after 5s, then after the top window (4m by default, or `ttlMs - 1m` up to 30m when the session tracks a longer prompt-cache lifetime) for each back-to-back idle wait; any wait that returns news, or 60s away from `wait`, restarts it at 5s. In the top-level interactive session a wait on owned jobs starts at the top window: an early return there can only end its turn, one more request than blocking until the result. A back-to-back wait that is the only tool call of its turn goes straight to the top window: an agent that answers an idle return with nothing but another `wait` has nothing else to do, so the early returns would only cost it requests. The top window stays inside the session's prompt-cache lifetime (4m for a 5-minute or unknown cache, up to 30m for a 1-hour cache), so an idle return still reads a warm cache while avoiding repeated 4-minute wakeups on long jobs (live job progress still streams to the UI every 500ms). The elapsed line names the window spent and what to do once nothing else is left: the top-level interactive session (the TUI transcript), whose next turn every result and message starts, is told to end its turn; any other agent, to call `wait` again right away with no other tool call. From the second back-to-back idle wait on, an elapsed wait appends a `<system-notice>` with the time spent waiting, telling the agent to make progress on everything that does not need the result and not to start `sleep` jobs just to keep calling `wait`. The tool description and that notice name the way to wait on a condition no job reports (a CI run, a deploy, a set time): one async `bash` watcher that exits once the condition holds, then end the turn (top-level interactive session) or call `wait`, whose result the watcher's finish delivers, instead of asking the user to check back later.
- With no owned job or service running, `wait` blocks for a reply when the caller sent a direct message (not a broadcast) during its current run to an agent that has not answered it since and is still running. The agent answers with a direct message back (a woken subagent's relayed turn output included), or by settling a job of it the caller owns (its spawn job, or the job of a turn the caller's message woke), which delivers its result. Any incoming direct message (other than `agent://<id>?progress`) ends `wait`. An `agent://all` broadcast never settles the question: one arriving from an agent asked while `wait` is blocking for a reply interrupts that `wait` so a later `wait` keeps blocking for the direct reply, while broadcasts received earlier or from other agents do not end `wait` and reach the caller when it returns. It also ends, without an error, once no agent asked can still answer: each one finished its turn without replying, or is blocked on the caller (a `wait` only the caller's result can end, entered after the question; an inline `task` spawn of it; an untimed eval handle wait on it). A reply that cannot come is what would park both sides.
- An `agent://<id>?progress` message from an agent asked is not its answer and does not end `wait`: `wait` keeps blocking for that agent while it is still live (even idle), and from then on only a direct message answers — not an `agent://all` broadcast or a settled job of the turn that sent the progress.
- Otherwise returns immediately with “Nothing to wait for”, naming any agent asked that finished without replying or cannot reply before the caller finishes.
- With no owned jobs, a service finishing returns a notice directing the caller to `proc://` for status/output; with jobs, the call returns their current snapshot/result instead.
- Results and peer messages also auto-deliver without calling `wait`. Continue useful work instead of polling.
- Queued peer messages are checked first. Already-settled but undelivered owned jobs are returned without another wait. A wake already queued before execution still lets `wait` drain its message or owned job instead of being skipped; host-owned notices inject at the next boundary after the normal wait result. If a peer message wins a race with job completion, that job remains eligible for normal async delivery.
- Job waits emit progress snapshots every 500 ms when an update callback is present. Job results/snapshots use `details: { op: "wait", jobs: ... }`; peer-message results use the messaging result shape.
- A running subagent's row carries its latest progress, e.g. ``- `AcpSurface` [task] — <label> — 5h7m · 90 req · $18.40 · ctx 160K/1M · stage: <stage>``: run time, requests, cost, context fill, self-estimated completion and stage, whichever its progress record reports. Bash and eval rows, and task rows without a progress record, stay ``- `<id>` [<type>] — <label>``. `read proc://` and `read proc://<id>` show the same progress on running task rows.
- A pending `wakeup` timer is not an execution job: it neither keeps `wait` blocked nor postpones stop hooks. Finish the turn after scheduling a timer.

## Related surfaces

- `read proc://` lists caller-visible jobs, wakeup timers and project services; `read proc://<id>` inspects state/output without consuming delivery.
- `write proc://<id>/kill` cancels a job, owned subagent or wakeup timer, or stops a service; no `content` needed. Bare `proc://<id>` writes send stdin only to a service, including empty input.
- `write agent://<id>` sends a peer message; `agent://all` broadcasts to visible live peers from the main agent only. Bare `read history://` discovers registered agent transcripts. The final result of a subagent is delivered to its parent automatically.
- Start supervised services with `bash` `name` and optional `ready`; inspect and control them through `proc://`.

## Delayed checkbacks with `wakeup`

`wakeup` is a discoverable tool available only in a persistent top-level interactive
session using a session store with exclusive writer leases (currently local file
storage), never print/RPC/ACP, disposable `/tan`, subagent or advisor sessions. Its input is:

```json
{
  "delaySeconds": 60,
  "prompt": "Check whether the local build has finished; report the result if still relevant.",
  "check": { "command": "test -f build.done && printf done || printf pending", "maxWaitSeconds": 600 }
}
```

- `delaySeconds`: integer 1–86400. `prompt`: nonblank, self-contained saved instruction
  data, at most 8000 characters. Latest user intent and current permissions supersede it.
- Without `check`, one follow-up is attempted after the delay. With `check`, a baseline
  is captured immediately, then the same command runs in the original cwd after each
  delay. Unchanged stdout/exit status does not invoke a model. Changed output, a nonzero
  exit, later failure/denial, timeout, output overflow, or the mandatory deadline causes
  one follow-up. A rejected initial approval/preflight fails scheduling without accepting
  a timer. Repeated unchanged checks compare against the original baseline.
- `check.command`: nonblank, at most 4000 characters. `check.maxWaitSeconds`: required
  integer from `delaySeconds` through 86400. Checks are serial, bounded to ten seconds
  including approval/preflight, and at most 8192 raw stdout bytes, hashed before any
  text decoding. Stderr is discarded. Only a SHA-256 digest/status is retained; no
  output artifact or minimizer capture is written. After cancellation, a subsequent
  check waits for the native process tree to terminate. Command text and the prompt
  are saved: never put credentials in them.
- Every baseline and later check uses current bash approvals, extension preflight,
  interception and git guards, including after restore. Conditional checks require the
  enabled native bash tool, not a replacement registered by an extension; fixed timers
  do not. Use bounded read-only checks: the scheduler does not make arbitrary shell
  commands read-only or safe.
- Eight timers may be pending, independently of execution-job capacity. They do not
  occupy execution slots, block `wait`, keep a process alive, or suppress stop hooks.
  Jobs/agents already auto-deliver: do not add redundant wakeups. Keep one timer per
  continuing watch; cancel old watches when intent changes.
- `read proc://` lists only pending timers, so terminal history cannot grow the table.
  `read proc://<wakeup-id>` still shows saved cancelled/claimed state by explicit ID.
  `write proc://<wakeup-id>/kill` persists cancellation before returning success.
  Once delivery is claimed it may already have happened; `/kill` explicitly refuses
  cancellation and never rewrites that claim as a successful cancellation.
- Closing OMP, `/new`, switching or forking suspends the old session's timers.
  Reopening the exact original session restores them, including overdue checkbacks,
  only after initial extension startup and tool activation have settled. Deferred
  extensions also finish loading before a check or follow-up. The strict owner
  reconciles newer durable entries before restoring, without changing the selected
  transcript branch; a missing, replaced or divergent journal fails closed and
  requires a normal coordinated reload. New sessions and forks never inherit timers.
  No shell checks run while closed; after an expired conditional deadline, the overdue
  notice fires without another check.
- Delivery is durably claimed **before** enqueueing the follow-up: a crash in that
  gap can lose it, rather than duplicate it. This is at-most-once delivery attempts,
  not exactly-once model execution. Cancelled and claimed timers are never replayed,
  even after transcript branch navigation. A strict session ownership lease prevents
  another live process from restoring the same owner's timers or running a baseline
  check. Contention or OS lease setup errors fail closed, without shell execution or
  delivery; the session writer's unrelated best-effort fallback is not used here.
  A later `wakeup` scheduling request retries activation under the same startup and
  authorization gates, taking a new strict lease and refreshing durable state first;
  there is no background lease polling.
