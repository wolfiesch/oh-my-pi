/**
 * A print run is long-lived: `--wait-async` runs host subagents for hours, and
 * each one reads `task.softRequestBudget` when it starts. A config.yml edit
 * that lands after the process loaded its settings must reach the run.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { type Args, parseArgs } from "@oh-my-pi/pi-coding-agent/cli/args";
import { resetSettingsForTest, Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { clearOmpExtensionCliRoots } from "@oh-my-pi/pi-coding-agent/discovery/omp-extension-roots";
import { runRootCommand } from "@oh-my-pi/pi-coding-agent/main";
import type { CreateAgentSessionResult } from "@oh-my-pi/pi-coding-agent/sdk";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { AgentStorage } from "@oh-my-pi/pi-coding-agent/session/agent-storage";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { cfgTaskSoftRequestBudget } from "@oh-my-pi/pi-coding-agent/task/settings";
import { postmortem, removeWithRetries } from "@oh-my-pi/pi-utils";

function configWithBudget(budget: number): string {
	return `marketplace:\n  autoUpdate: "off"\ntask:\n  softRequestBudget: ${budget}\n`;
}

describe("a config.yml edit after a print run loaded its settings", () => {
	let root = "";

	beforeEach(async () => {
		resetSettingsForTest();
		root = await fs.mkdtemp(path.join(os.tmpdir(), "omp-print-live-settings-"));
	});

	afterEach(async () => {
		// `runRootCommand` registers the CLI's extension roots process-wide.
		clearOmpExtensionCliRoots();
		resetSettingsForTest();
		// `Settings.init` opened `<agentDir>/agent.db`; Windows cannot delete it while open.
		AgentStorage.close();
		await removeWithRetries(root);
	});

	it("reaches the running session", async () => {
		const agentDir = path.join(root, "agent");
		const project = path.join(root, "project");
		const config = path.join(agentDir, "config.yml");
		await fs.mkdir(path.join(project, ".git"), { recursive: true });
		await Bun.write(config, configWithBudget(200));
		const settings = await Settings.init({ cwd: project, agentDir });
		expect(cfgTaskSoftRequestBudget.get(settings)).toBe(200);
		await Bun.write(config, configWithBudget(400));

		const applied = Promise.withResolvers<void>();
		const stopListening = settings.onLayersChange(() => {
			if (cfgTaskSoftRequestBudget.get(settings) === 400) applied.resolve();
		});
		const authStorage = await AuthStorage.create(":memory:");
		const manager = SessionManager.create(project, path.join(root, "sessions"));
		let budgetSeenByRun: number | undefined;
		const session = {
			extensionRunner: undefined,
			completeExtensionStartup: async () => {},
			model: { provider: "anthropic", id: "test-model" },
			settings,
			sessionManager: manager,
			subscribe: () => {},
			addDisposer: () => {},
			setScopedModelsRefresher: () => {},
			getAllToolNames: () => [],
			validateRetryFallbackChains: () => {},
			getLastAssistantMessage: () => undefined,
			disableStopTimeTodoReminders: () => {},
			prepareForHeadlessAdvisorDrain: () => {},
			waitForIdle: async () => {},
			setTextOutputCommitted: () => {},
			waitForAdvisorCatchup: async () => true,
			prompt: async () => {
				// Without a live reload this never settles and the test times out.
				await applied.promise;
				budgetSeenByRun = cfgTaskSoftRequestBudget.get(settings);
			},
			dispose: () => manager.close(),
		} as unknown as AgentSession;
		const quitSpy = spyOn(postmortem, "quit").mockImplementation(async () => {});
		const argv = ["--print", "hello"];
		const parsed: Args = parseArgs(argv);
		parsed.noExtensions = true;
		parsed.noSkills = true;
		parsed.noRules = true;
		parsed.noTools = true;
		parsed.noLsp = true;
		parsed.sessionDir = path.join(root, "sessions");
		try {
			await runRootCommand(parsed, argv, {
				discoverAuthStorage: async () => authStorage,
				settings,
				createAgentSession: async () => ({ session }) as unknown as CreateAgentSessionResult,
			});
		} finally {
			stopListening();
			settings.stopWatching();
			quitSpy.mockRestore();
			authStorage.close();
			await manager.close().catch(() => undefined);
		}
		expect(budgetSeenByRun).toBe(400);
	}, 10_000);
});
