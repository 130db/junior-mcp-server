import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { server } from "./server.js";

describe("server info", () => {
	it("reports the package.json version", async () => {
		const pkg = JSON.parse(
			readFileSync(new URL("../package.json", import.meta.url), "utf-8"),
		) as { version: string };
		const [clientTransport, serverTransport] =
			InMemoryTransport.createLinkedPair();
		const client = new Client({ name: "test", version: "0" });
		await server.connect(serverTransport);
		await client.connect(clientTransport);

		expect(client.getServerVersion()?.version).toBe(pkg.version);

		await client.close();
	});
});
