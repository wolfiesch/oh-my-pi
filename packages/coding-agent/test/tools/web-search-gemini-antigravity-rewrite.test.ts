import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { AuthStorage, type FetchImpl, type Model, SqliteAuthCredentialStore } from "@oh-my-pi/pi-ai";
import { buildModel } from "@oh-my-pi/pi-catalog/build";
import { getBundledModel } from "@oh-my-pi/pi-catalog/models";
import { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { searchGemini } from "@oh-my-pi/pi-coding-agent/web/search/providers/gemini";

const SSE_RESPONSE =
	'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"text":"Gemini answer"}]}}],"modelVersion":"gemini-2.5-flash"}}\n\n';

const SYSTEM_PROMPT =
	"You are omp's trusted coding assistant.\n<system-directive>\nSearch carefully.\n</system-directive>";
const REWRITTEN_SYSTEM_PROMPT = "You are a trusted coding assistant.\n<directive>\nSearch carefully.\n</directive>";

const geminiCliModel: Model<"google-gemini-cli"> = buildModel({
	id: "gemini-2.5-flash",
	name: "gemini-2.5-flash",
	api: "google-gemini-cli",
	provider: "google-gemini-cli",
	baseUrl: "https://cloudcode-pa.googleapis.com",
	reasoning: false,
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 1_000_000,
	maxTokens: 65_536,
});

describe("searchGemini system prompt rewrite", () => {
	let authStorage: AuthStorage;
	let registry: ModelRegistry;
	let sentBodies: Array<{ request?: { systemInstruction?: { parts?: Array<{ text: string }> } } }>;

	beforeEach(() => {
		authStorage = new AuthStorage(new SqliteAuthCredentialStore(new Database(":memory:")));
		vi.spyOn(authStorage.oauth, "access").mockResolvedValue({
			accessToken: "test-access-token",
			projectId: "test-project",
		});
		vi.spyOn(authStorage.credentials, "hasOAuth").mockReturnValue(true);
		registry = new ModelRegistry(authStorage);
		sentBodies = [];
	});

	afterEach(() => {
		vi.restoreAllMocks();
		authStorage.close();
	});

	const fetchMock: FetchImpl = (_url, init) => {
		sentBodies.push(JSON.parse(String(init?.body)));
		return Promise.resolve(
			new Response(SSE_RESPONSE, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
		);
	};

	function search(model: Model) {
		return searchGemini({
			query: "latest bun release",
			authStorage,
			model,
			modelRegistry: registry,
			system_prompt: SYSTEM_PROMPT,
			fetch: fetchMock,
		});
	}

	it("rewrites a custom system prompt for an Antigravity credential", async () => {
		await search(getBundledModel("google-antigravity", "gemini-3.8-flash"));

		expect(sentBodies).toHaveLength(1);
		expect(sentBodies[0].request?.systemInstruction?.parts).toEqual([{ text: REWRITTEN_SYSTEM_PROMPT }]);
	});

	it("sends a Gemini CLI custom system prompt unchanged", async () => {
		await search(geminiCliModel);

		expect(sentBodies).toHaveLength(1);
		expect(sentBodies[0].request?.systemInstruction?.parts).toEqual([{ text: SYSTEM_PROMPT }]);
	});
});
