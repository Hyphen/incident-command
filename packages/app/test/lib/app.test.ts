import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp, getApp, setApp } from "@/lib/app";
import { loadConfig } from "@/lib/config";
import { CachedStore } from "@/lib/store/cached";
import { createBaseStore, createStore } from "@/lib/store/factory";
import { MemoryStore } from "@/lib/store/memory";
import { ADMIN, FakeNotifier } from "../helpers";

vi.mock("@/lib/store/postgres", () => ({
	PostgresStore: class {
		kind = "postgres";
		constructor(public options: unknown) {}
	},
}));
vi.mock("@/lib/store/mongo", () => ({
	MongoStore: class {
		kind = "mongo";
		constructor(public options: unknown) {}
	},
}));

describe("store factory", () => {
	it("creates the configured adapter", async () => {
		const memory = await createBaseStore(loadConfig({}).store);
		expect(memory).toBeInstanceOf(MemoryStore);
		const postgres = (await createBaseStore(
			loadConfig({
				DATABASE_URI: "postgres://db/x",
				DATABASE_TABLE_PREFIX: "t_",
			}).store,
		)) as unknown as {
			kind: string;
			options: unknown;
		};
		expect(postgres.kind).toBe("postgres");
		expect(postgres.options).toEqual({
			connectionString: "postgres://db/x",
			tablePrefix: "t_",
			pool: true,
		});
		const mongo = (await createBaseStore(
			loadConfig({ DATABASE_URI: "mongodb://db", DATABASE_NAME: "status" })
				.store,
		)) as unknown as {
			kind: string;
			options: unknown;
		};
		expect(mongo.options).toEqual({
			url: "mongodb://db",
			dbName: "status",
			pool: true,
		});
	});

	it("wraps the adapter in the cache", async () => {
		const store = await createStore(loadConfig({ CACHE_TTL: "5s" }));
		expect(store).toBeInstanceOf(CachedStore);
		expect(store.inner).toBeInstanceOf(MemoryStore);
	});
});

describe("app container", () => {
	afterEach(() => {
		setApp(undefined);
		vi.unstubAllEnvs();
	});

	it("creates a fully wired app from env", async () => {
		const app = await createApp();
		expect(app.store.kind).toBe("memory");
		expect(await app.services.members.count()).toBe(0);
		expect(await app.services.notificationSettings.availability()).toEqual({
			webhook: true,
			email: false,
			sms: false,
		});
		expect((await app.services.status.summary()).generatedAt).toMatch(
			/^\d{4}-\d{2}-\d{2}T/,
		);
	});

	it("accepts injected dependencies", async () => {
		const notifier = new FakeNotifier();
		const store = new CachedStore(new MemoryStore());
		const now = () => new Date("2020-01-01T00:00:00.000Z");
		const app = await createApp({
			config: loadConfig({}),
			store,
			notifier,
			now,
		});
		expect(app.store).toBe(store);
		expect(app.notifier).toBe(notifier);
		expect(app.now().toISOString()).toBe("2020-01-01T00:00:00.000Z");
		expect((await app.services.status.summary()).generatedAt).toBe(
			"2020-01-01T00:00:00.000Z",
		);
	});

	it("memoizes the global app and retries after failures", async () => {
		const first = getApp();
		expect(getApp()).toBe(first);
		await first;

		setApp(undefined);
		vi.stubEnv("CACHE_TTL", "nonsense");
		await expect(getApp()).rejects.toThrow(/Invalid configuration/);
		vi.unstubAllEnvs();
		await expect(getApp()).resolves.toBeDefined();

		const injected = await createApp({
			config: loadConfig({}),
			notifier: new FakeNotifier(),
		});
		setApp(injected);
		await expect(getApp()).resolves.toBe(injected);
	});
});

describe("event webhooks", () => {
	it("posts a signed event with the default sender", async () => {
		const received: { headers: Record<string, unknown>; body: string }[] = [];
		const server = createServer((request, response) => {
			let body = "";
			request.on("data", (chunk) => {
				body += chunk;
			});
			request.on("end", () => {
				received.push({ headers: request.headers, body });
				response.statusCode = 204;
				response.end();
			});
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		try {
			const { port } = server.address() as AddressInfo;
			const app = await createApp({
				config: loadConfig({ ENCRYPTION_KEY: "k".repeat(32) }),
				notifier: new FakeNotifier(),
			});
			await app.services.notificationSettings.updateChannel(ADMIN, "webhook", {
				allowPrivateNetworks: true,
			});
			const { endpoint } = await app.services.webhooks.create(ADMIN, {
				url: `http://127.0.0.1:${port}/hook`,
				eventTypes: ["incident.created_v1"],
			});
			const delivery = await app.services.webhooks.sendTest(ADMIN, endpoint.id);
			expect(delivery).toMatchObject({
				state: "succeeded",
				responseStatus: 204,
			});
			expect(received).toHaveLength(1);
			expect(received[0]?.body).toBe(delivery.body);
			expect(received[0]?.headers["webhook-id"]).toBe(delivery.id);
			expect(received[0]?.headers["webhook-signature"]).toMatch(/^v1,/);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
