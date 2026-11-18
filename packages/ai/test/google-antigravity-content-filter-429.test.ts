import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as AIError from "@oh-my-pi/pi-ai/error";
import {
	ANTIGRAVITY_CONTENT_FILTER_NOTE,
	isAntigravityContentFilter429,
	streamGoogleGeminiCli,
} from "@oh-my-pi/pi-ai/providers/google-gemini-cli";
import type { Context, FetchImpl, Model } from "@oh-my-pi/pi-ai/types";
import { buildModel } from "@oh-my-pi/pi-catalog/build";

const DAILY = "https://daily-cloudcode-pa.googleapis.com";
const SANDBOX = "https://daily-cloudcode-pa.sandbox.googleapis.com";
const CONTENT_FILTER_BODY = JSON.stringify({
	error: { code: 429, message: "Resource has been exhausted (e.g. check quota).", status: "RESOURCE_EXHAUSTED" },
});
const QUOTA_BODY = JSON.stringify({
	error: {
		code: 429,
		message: "Resource has been exhausted (e.g. check quota).",
		status: "RESOURCE_EXHAUSTED",
		details: [
			{
				"@type": "type.googleapis.com/google.rpc.QuotaFailure",
				violations: [{ subject: "project:proj-123", description: "Per-minute capacity" }],
			},
		],
	},
});
const OK_FRAME = {
	response: { candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] },
};

const context: Context = { messages: [{ role: "user", content: "hi", timestamp: 1 }] };

function createModel(provider: "google-antigravity" | "google-gemini-cli"): Model<"google-gemini-cli"> {
	return buildModel({
		id: provider === "google-antigravity" ? "gemini-3-flash" : "gemini-2.5-flash",
		name: "Gemini",
		api: "google-gemini-cli",
		provider,
		baseUrl: DAILY,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 200_000,
		maxTokens: 32_000,
	});
}

const saved = process.env.PI_AI_ANTIGRAVITY_VERSION;
beforeEach(() => {
	// Pin the client version so the manifest lookup never reaches the injected fetch.
	process.env.PI_AI_ANTIGRAVITY_VERSION = "2.19.1";
});
afterEach(() => {
	if (saved === undefined) delete process.env.PI_AI_ANTIGRAVITY_VERSION;
	else process.env.PI_AI_ANTIGRAVITY_VERSION = saved;
});

/** Fake fetch: every endpoint answers `reply(endpoint, attemptOnEndpoint)`; requests are recorded. */
function fakeFetch(reply: (endpoint: string, attempt: number) => Response) {
	const requests: string[] = [];
	const attempts = new Map<string, number>();
	const fetchMock: FetchImpl = async input => {
		const url = input instanceof Request ? input.url : input.toString();
		const endpoint = url.startsWith(SANDBOX) ? SANDBOX : DAILY;
		requests.push(endpoint);
		const attempt = attempts.get(endpoint) ?? 0;
		attempts.set(endpoint, attempt + 1);
		const response = reply(endpoint, attempt);
		Object.defineProperty(response, "url", { value: `${endpoint}/v1internal:streamGenerateContent?alt=sse` });
		return response;
	};
	return { fetchMock, requests };
}

function run(provider: "google-antigravity" | "google-gemini-cli", fetchMock: FetchImpl) {
	return streamGoogleGeminiCli(createModel(provider), context, {
		apiKey: JSON.stringify({ token: "token", projectId: "proj-123" }),
		antigravityEndpointMode: "auto",
		// A 1 ms cap keeps the default retry schedule instant; hints longer than it fail fast.
		maxRetryDelayMs: 1,
		fetch: fetchMock,
	}).result();
}

const json = (status: number, body: string) =>
	new Response(body, { status, headers: { "Content-Type": "application/json" } });

describe("isAntigravityContentFilter429", () => {
	it("matches only the bare RESOURCE_EXHAUSTED 429", () => {
		expect(isAntigravityContentFilter429(429, CONTENT_FILTER_BODY)).toBe(true);
		expect(isAntigravityContentFilter429(429, `[${CONTENT_FILTER_BODY}]`)).toBe(true);
		expect(isAntigravityContentFilter429(429, QUOTA_BODY)).toBe(false);
		expect(isAntigravityContentFilter429(503, CONTENT_FILTER_BODY)).toBe(false);
		expect(isAntigravityContentFilter429(429, "not json")).toBe(false);
		expect(isAntigravityContentFilter429(429, "null")).toBe(false);
		expect(isAntigravityContentFilter429(429, "{}")).toBe(false);
		expect(
			isAntigravityContentFilter429(
				429,
				JSON.stringify({
					error: { code: 429, message: "Quota exceeded for metric", status: "RESOURCE_EXHAUSTED" },
				}),
			),
		).toBe(false);
	});

	it("treats an empty details array as no details", () => {
		const body = JSON.stringify({
			error: {
				code: 429,
				message: "Resource has been exhausted (e.g. check quota).",
				status: "RESOURCE_EXHAUSTED",
				details: [],
			},
		});
		expect(isAntigravityContentFilter429(429, body)).toBe(true);
	});

	it("carries a note the error classifier reads as content-blocked and never retries", () => {
		const error = new AIError.GeminiCliApiError(
			`Cloud Code Assist API error (429): ${ANTIGRAVITY_CONTENT_FILTER_NOTE}${CONTENT_FILTER_BODY}`,
			429,
		);
		const id = AIError.classify(error);
		expect(AIError.is(id, AIError.Flag.ContentBlocked)).toBe(true);
		expect(AIError.retriable(id)).toBe(false);
	});
});

describe("streamGoogleGeminiCli content-filter 429", () => {
	it("sends a content-filter 429 exactly once, without failover or retries, and reports it content-blocked", async () => {
		const { fetchMock, requests } = fakeFetch(() => json(429, CONTENT_FILTER_BODY));
		const result = await run("google-antigravity", fetchMock);

		expect(requests).toHaveLength(1);
		expect(result.stopReason).toBe("error");
		expect(result.errorStatus).toBe(429);
		expect(result.errorMessage).toContain(ANTIGRAVITY_CONTENT_FILTER_NOTE.trim());
		expect(AIError.is(result.errorId, AIError.Flag.ContentBlocked)).toBe(true);
		expect(AIError.retriable(result.errorId)).toBe(false);
	});

	it("still fails over and retries a 429 that carries QuotaFailure details", async () => {
		const { fetchMock, requests } = fakeFetch(() => json(429, QUOTA_BODY));
		const result = await run("google-antigravity", fetchMock);

		// One try on the first endpoint, then the last endpoint's full retry budget.
		expect(requests[0]).toBe(DAILY);
		expect(requests.length).toBeGreaterThan(2);
		expect(requests.filter(endpoint => endpoint === SANDBOX).length).toBeGreaterThan(1);
		expect(result.stopReason).toBe("error");
		expect(result.errorStatus).toBe(429);
		expect(result.errorMessage).not.toContain("content_filter");
		expect(AIError.is(result.errorId, AIError.Flag.ContentBlocked)).toBe(false);
	});

	it("fails over from a quota 429 to the second endpoint and succeeds there", async () => {
		const { fetchMock, requests } = fakeFetch(endpoint =>
			endpoint === DAILY
				? json(429, QUOTA_BODY)
				: new Response(`data: ${JSON.stringify(OK_FRAME)}\n\n`, {
						status: 200,
						headers: { "Content-Type": "text/event-stream" },
					}),
		);
		const result = await run("google-antigravity", fetchMock);

		expect(requests).toEqual([DAILY, SANDBOX]);
		expect(result.stopReason).toBe("stop");
	});

	it("retries a content-filter-shaped 429 on a bare Gemini CLI request as before", async () => {
		const { fetchMock, requests } = fakeFetch(() => json(429, CONTENT_FILTER_BODY));
		const result = await run("google-gemini-cli", fetchMock);

		expect(requests.length).toBeGreaterThan(1);
		expect(result.stopReason).toBe("error");
		expect(result.errorMessage).not.toContain("content_filter");
	});
});
