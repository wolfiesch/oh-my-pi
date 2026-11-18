import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { type } from "@oh-my-pi/omptype";
import { buildRequest, streamGoogleGeminiCli } from "@oh-my-pi/pi-ai/providers/google-gemini-cli";
import type { Context, FetchImpl, Model, Tool } from "@oh-my-pi/pi-ai/types";
import { buildModel } from "@oh-my-pi/pi-catalog/build";

const OMP_OPENER = "You are omp's trusted coding assistant.";
const OMP_OPENER_REWRITTEN = "You are a trusted coding assistant.";
const XD_LINE = "Read xd://<tool> for full docs + JSON schema before first use.";
const XD_LINE_REWRITTEN = "Before first use, read xd://<tool> for full docs + JSON schema.";

function createModel(provider: "google-gemini-cli" | "google-antigravity"): Model<"google-gemini-cli"> {
	const id = provider === "google-antigravity" ? "gemini-3-flash" : "gemini-2.5-flash";
	return buildModel({
		id,
		name: id,
		api: "google-gemini-cli",
		provider,
		baseUrl: "https://example.com",
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 200_000,
		maxTokens: 8_192,
	});
}

const tools: Tool[] = [
	{
		name: "probe",
		description: `Probe things.\n${XD_LINE}\nTRAILING TEXT`,
		parameters: type({ path: "string" }),
	},
];

function createContext(): Context {
	return {
		systemPrompt: [
			`${OMP_OPENER}\n\n# Engineering\n- Keep it simple.`,
			`<system-directive>\nbe brief\n</system-directive>`,
		],
		messages: [{ role: "user", content: "hello", timestamp: 1 }],
		tools,
	};
}

type Payload = {
	request: {
		systemInstruction?: { parts: Array<{ text: string }> };
		tools?: Array<{ functionDeclarations: Array<{ name: string; description?: string }> }>;
	};
};

describe("buildRequest prompt rewrite", () => {
	it("rewrites the system instruction parts and tool descriptions for Antigravity", () => {
		const payload = buildRequest(createModel("google-antigravity"), createContext(), "proj-123", {}, true) as Payload;
		expect(payload.request.systemInstruction?.parts.map(part => part.text)).toEqual([
			`${OMP_OPENER_REWRITTEN}\n\n# Engineering\n- Keep it simple.`,
			"<directive>\nbe brief\n</directive>",
		]);
		const [declaration] = payload.request.tools![0].functionDeclarations;
		expect(declaration.description).toBe(`Probe things.\n${XD_LINE_REWRITTEN}\nTRAILING TEXT`);
		expect(JSON.stringify(payload).toLowerCase()).not.toContain("omp's trusted");
	});

	it("sends a Gemini CLI request byte-identical to the unrewritten text", () => {
		const context = createContext();
		const payload = buildRequest(createModel("google-gemini-cli"), context, "proj-123", {}, false) as Payload;
		expect(payload.request.systemInstruction?.parts.map(part => part.text)).toEqual(context.systemPrompt!);
		const [declaration] = payload.request.tools![0].functionDeclarations;
		expect(declaration.description).toBe(tools[0].description);
		const serialized = JSON.stringify(payload);
		expect(serialized).toContain(JSON.stringify(OMP_OPENER).slice(1, -1));
		expect(serialized).toContain("<system-directive>");
	});

	it("leaves tool descriptions without a turned-away line untouched for Antigravity", () => {
		const context: Context = {
			messages: [{ role: "user", content: "hi", timestamp: 1 }],
			tools: [{ name: "plain", description: "Reads a file.", parameters: type({ path: "string" }) }],
		};
		const payload = buildRequest(createModel("google-antigravity"), context, "proj-123", {}, true) as Payload;
		expect(payload.request.tools![0].functionDeclarations[0].description).toBe("Reads a file.");
		expect(payload.request.systemInstruction).toBeUndefined();
	});
});

describe("streamGoogleGeminiCli wire bodies", () => {
	const saved = process.env.PI_AI_ANTIGRAVITY_VERSION;
	beforeEach(() => {
		// Pin the client version so the manifest lookup never reaches the injected fetch.
		process.env.PI_AI_ANTIGRAVITY_VERSION = "2.19.1";
	});
	afterEach(() => {
		if (saved === undefined) delete process.env.PI_AI_ANTIGRAVITY_VERSION;
		else process.env.PI_AI_ANTIGRAVITY_VERSION = saved;
	});

	async function sentBody(provider: "google-gemini-cli" | "google-antigravity"): Promise<string> {
		const bodies: string[] = [];
		const fetchMock: FetchImpl = async (_input, init) => {
			bodies.push(String(init?.body));
			const frame = {
				response: { candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] },
			};
			return new Response(`data: ${JSON.stringify(frame)}\n\n`, {
				status: 200,
				headers: { "Content-Type": "text/event-stream" },
			});
		};
		const result = await streamGoogleGeminiCli(createModel(provider), createContext(), {
			apiKey: JSON.stringify({ token: "token", projectId: "proj-123" }),
			fetch: fetchMock,
		}).result();
		expect(result.stopReason).toBe("stop");
		expect(bodies).toHaveLength(1);
		return bodies[0];
	}

	it("rewrites the Antigravity system instruction and tool descriptions on the wire", async () => {
		const body = await sentBody("google-antigravity");
		expect(body).toContain(OMP_OPENER_REWRITTEN);
		expect(body).toContain("<directive>");
		expect(body).toContain(XD_LINE_REWRITTEN);
		expect(body).not.toContain("omp's trusted");
		expect(body).not.toContain("<system-directive>");
	});

	it("sends the Gemini CLI wire body unchanged", async () => {
		const body = await sentBody("google-gemini-cli");
		const parsed = JSON.parse(body) as Payload & { request: Payload["request"] };
		expect(parsed.request.systemInstruction?.parts.map(part => part.text)).toEqual(createContext().systemPrompt!);
		expect(parsed.request.tools![0].functionDeclarations[0].description).toBe(tools[0].description);
	});
});
