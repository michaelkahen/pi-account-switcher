import assert from "node:assert/strict";
import { chmod, mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";

const commands = {
	primary: resolve("bin/pi-primary.mjs"),
	secondary: resolve("bin/pi-secondary.mjs"),
};

async function readJson(path) {
	try {
		return JSON.parse(await readFile(path, "utf8"));
	} catch (error) {
		throw new Error(`Could not parse test JSON at ${path}: ${String(error)}`);
	}
}

function execute(profile, args, env) {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(process.execPath, [commands[profile], ...args], {
			env: { ...process.env, ...env },
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => (stdout += chunk));
		child.stderr.on("data", (chunk) => (stderr += chunk));
		child.once("error", reject);
		child.once("exit", (code) => resolvePromise({ code, stdout, stderr }));
	});
}

async function fixture() {
	const root = await mkdtemp(join(tmpdir(), "pi-account-test-"));
	const base = join(root, "agent");
	const home = join(root, "switcher");
	await mkdir(base, { recursive: true });
	return {
		root,
		base,
		home,
		env: { PI_ACCOUNT_BASE_DIR: base, PI_ACCOUNT_SWITCH_HOME: home },
	};
}

test("init creates fixed profiles and imports auth without exposing it", async () => {
	const { base, home, env } = await fixture();
	const auth =
		'{"openai-codex":{"type":"oauth","refresh":"sensitive-test-value"}}';
	await writeFile(join(base, "auth.json"), auth, { mode: 0o600 });

	const result = await execute("primary", ["init"], env);
	assert.equal(result.code, 0, result.stderr);
	assert.equal(
		await readFile(join(home, "profiles", "primary", "auth.json"), "utf8"),
		auth,
	);
	assert.equal(result.stdout.includes("sensitive-test-value"), false);
	assert.equal(
		(await readFile(join(home, "current"), "utf8")).trim(),
		"primary",
	);
});

test("dedicated commands launch their matching profiles", async () => {
	const { root, home, env } = await fixture();
	assert.equal((await execute("primary", ["init"], env)).code, 0);

	const fakePi = join(root, "fake-pi.mjs");
	const launchedProfile = join(root, "launched-profile");
	await writeFile(
		fakePi,
		`#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
await writeFile(${JSON.stringify(launchedProfile)}, process.env.PI_ACCOUNT_PROFILE);
`,
		{ mode: 0o755 },
	);
	await chmod(fakePi, 0o755);

	const launched = await execute("secondary", [], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
	});
	assert.equal(launched.code, 0, launched.stderr);
	assert.equal(await readFile(launchedProfile, "utf8"), "secondary");
	assert.equal(
		(await readFile(join(home, "current"), "utf8")).trim(),
		"secondary",
	);

	const listed = await execute("primary", ["list"], env);
	assert.equal(listed.code, 0);
	assert.match(listed.stdout, /\* secondary/);
});

test("all non-OpenAI credentials are shared while OpenAI OAuth remains profile-specific", async () => {
	const { root, base, home, env } = await fixture();
	const primaryAuth = {
		"openai-codex": { type: "oauth", refresh: "openai-primary" },
		xai: { type: "oauth", refresh: "xai-shared" },
	};
	await writeFile(join(base, "auth.json"), JSON.stringify(primaryAuth), {
		mode: 0o600,
	});
	const initialized = await execute("primary", ["init"], env);
	assert.equal(initialized.code, 0);

	const fakePi = join(root, "fake-pi.mjs");
	const observedAuth = join(root, "observed-auth.json");
	await writeFile(
		fakePi,
		`#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
const path = join(process.env.PI_CODING_AGENT_DIR, "auth.json");
const auth = JSON.parse(await readFile(path, "utf8"));
if (process.env.PI_TEST_REFRESH_XAI) {
  auth.xai.refresh = process.env.PI_TEST_REFRESH_XAI;
}
if (process.env.PI_TEST_OBSERVE_AUTH) {
  await writeFile(process.env.PI_TEST_OBSERVE_AUTH, JSON.stringify(auth), { mode: 0o600 });
}
await writeFile(path, JSON.stringify(auth), { mode: 0o600 });
`,
		{ mode: 0o755 },
	);
	await chmod(fakePi, 0o755);
	const firstSecondaryLaunch = await execute("secondary", [], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
	});
	assert.equal(firstSecondaryLaunch.code, 0);

	const secondaryAuth = await readJson(
		join(home, "profiles", "secondary", "auth.json"),
	);
	assert.equal(secondaryAuth.xai.refresh, "xai-shared");
	assert.equal(Object.hasOwn(secondaryAuth, "openai-codex"), false);

	const addedOpenRouterKey = "openrouter-secondary-key";
	secondaryAuth.openrouter = { type: "api_key", key: addedOpenRouterKey };
	await writeFile(
		join(home, "profiles", "secondary", "auth.json"),
		JSON.stringify(secondaryAuth),
		{ mode: 0o600 },
	);

	const migratedPrimaryLaunch = await execute("primary", [], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
		PI_TEST_OBSERVE_AUTH: observedAuth,
	});
	assert.equal(migratedPrimaryLaunch.code, 0);
	const migratedPrimary = await readJson(observedAuth);
	assert.equal(migratedPrimary.openrouter.key, addedOpenRouterKey);
	assert.equal(migratedPrimary["openai-codex"].refresh, "openai-primary");

	const refreshedSecondaryLaunch = await execute("secondary", [], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
		PI_TEST_REFRESH_XAI: "xai-refreshed",
	});
	assert.equal(refreshedSecondaryLaunch.code, 0);
	const primaryLaunch = await execute("primary", [], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
		PI_TEST_OBSERVE_AUTH: observedAuth,
	});
	assert.equal(primaryLaunch.code, 0);

	const updatedPrimary = await readJson(
		join(home, "profiles", "primary", "auth.json"),
	);
	assert.equal(updatedPrimary.xai.refresh, "xai-refreshed");
	assert.equal(updatedPrimary["openai-codex"].refresh, "openai-primary");
	assert.equal(updatedPrimary.openrouter.key, addedOpenRouterKey);
	const launchedPrimary = await readJson(observedAuth);
	assert.equal(launchedPrimary.openrouter.key, addedOpenRouterKey);
	assert.equal(launchedPrimary["openai-codex"].refresh, "openai-primary");
});

test("a swap request relaunches the exact session with the target profile", async () => {
	const { root, home, env } = await fixture();
	assert.equal((await execute("primary", ["init"], env)).code, 0);

	const fakePi = join(root, "fake-pi.mjs");
	const log = join(root, "launches.jsonl");
	await writeFile(
		fakePi,
		`#!/usr/bin/env node
import { appendFile, writeFile } from "node:fs/promises";
const record = { profile: process.env.PI_ACCOUNT_PROFILE, args: process.argv.slice(2) };
await appendFile(${JSON.stringify(log)}, JSON.stringify(record) + "\\n");
if (process.env.PI_ACCOUNT_PROFILE === "primary") {
  await writeFile(process.env.PI_ACCOUNT_SWITCH_REQUEST, JSON.stringify({
    target: "secondary",
    sessionFile: "/tmp/exact-session.jsonl"
  }), { mode: 0o600 });
}
`,
	);
	await chmod(fakePi, 0o755);

	const launched = await execute("primary", [], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
	});
	assert.equal(launched.code, 0, launched.stderr);
	const records = (await readFile(log, "utf8"))
		.trim()
		.split("\n")
		.map(JSON.parse);
	assert.equal(records.length, 2);
	assert.equal(records[0].profile, "primary");
	assert.equal(records[1].profile, "secondary");
	assert.deepEqual(records[1].args.slice(-2), [
		"--session",
		"/tmp/exact-session.jsonl",
	]);
	assert.equal(
		(await readFile(join(home, "current"), "utf8")).trim(),
		"secondary",
	);
});
