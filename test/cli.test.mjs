import assert from "node:assert/strict";
import { chmod, mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";

const cli = resolve("bin/pi-account.mjs");

async function readJson(path) {
	try {
		return JSON.parse(await readFile(path, "utf8"));
	} catch (error) {
		throw new Error(`Could not parse test JSON at ${path}: ${String(error)}`);
	}
}

function execute(args, env) {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(process.execPath, [cli, ...args], {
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

test("init imports auth without exposing its contents", async () => {
	const { base, home, env } = await fixture();
	const auth =
		'{"openai-codex":{"type":"oauth","refresh":"sensitive-test-value"}}';
	await writeFile(join(base, "auth.json"), auth, { mode: 0o600 });

	const result = await execute(["init", "one", "two"], env);
	assert.equal(result.code, 0, result.stderr);
	assert.equal(
		await readFile(join(home, "profiles", "one", "auth.json"), "utf8"),
		auth,
	);
	assert.equal(result.stdout.includes("sensitive-test-value"), false);
	assert.equal((await readFile(join(home, "current"), "utf8")).trim(), "one");
});

test("use and list track the default profile", async () => {
	const { env } = await fixture();
	assert.equal((await execute(["init", "one", "two"], env)).code, 0);
	assert.equal((await execute(["use", "two"], env)).code, 0);
	const listed = await execute(["list"], env);
	assert.equal(listed.code, 0);
	assert.match(listed.stdout, /\* two/);
});

test("xAI OAuth is shared while OpenAI OAuth remains profile-specific", async () => {
	const { root, base, home, env } = await fixture();
	const primaryAuth = {
		"openai-codex": { type: "oauth", refresh: "openai-primary" },
		xai: { type: "oauth", refresh: "xai-shared" },
	};
	await writeFile(join(base, "auth.json"), JSON.stringify(primaryAuth), {
		mode: 0o600,
	});
	const initialized = await execute(["init", "one", "two"], env);
	assert.equal(initialized.code, 0);

	const fakePi = join(root, "fake-pi.mjs");
	await writeFile(
		fakePi,
		`#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
if (process.env.PI_TEST_REFRESH_XAI) {
  const path = join(process.env.PI_CODING_AGENT_DIR, "auth.json");
  const auth = JSON.parse(await readFile(path, "utf8"));
  auth.xai.refresh = process.env.PI_TEST_REFRESH_XAI;
  await writeFile(path, JSON.stringify(auth), { mode: 0o600 });
}
`,
		{ mode: 0o755 },
	);
	await chmod(fakePi, 0o755);
	const firstSecondaryLaunch = await execute(["two"], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
	});
	assert.equal(firstSecondaryLaunch.code, 0);

	const secondaryAuth = await readJson(
		join(home, "profiles", "two", "auth.json"),
	);
	assert.equal(secondaryAuth.xai.refresh, "xai-shared");
	assert.equal(Object.hasOwn(secondaryAuth, "openai-codex"), false);

	secondaryAuth["openai-codex"] = {
		type: "oauth",
		refresh: "openai-secondary",
	};
	await writeFile(
		join(home, "profiles", "two", "auth.json"),
		JSON.stringify(secondaryAuth),
		{ mode: 0o600 },
	);
	const refreshedSecondaryLaunch = await execute(["two"], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
		PI_TEST_REFRESH_XAI: "xai-refreshed",
	});
	assert.equal(refreshedSecondaryLaunch.code, 0);
	const primaryLaunch = await execute(["one"], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
	});
	assert.equal(primaryLaunch.code, 0);

	const updatedPrimary = await readJson(
		join(home, "profiles", "one", "auth.json"),
	);
	assert.equal(updatedPrimary.xai.refresh, "xai-refreshed");
	assert.equal(updatedPrimary["openai-codex"].refresh, "openai-primary");
});

test("a swap request relaunches the exact session with the target profile", async () => {
	const { root, home, env } = await fixture();
	assert.equal((await execute(["init", "one", "two"], env)).code, 0);

	const fakePi = join(root, "fake-pi.mjs");
	const log = join(root, "launches.jsonl");
	await writeFile(
		fakePi,
		`#!/usr/bin/env node
import { appendFile, writeFile } from "node:fs/promises";
const record = { profile: process.env.PI_ACCOUNT_PROFILE, args: process.argv.slice(2) };
await appendFile(${JSON.stringify(log)}, JSON.stringify(record) + "\\n");
if (process.env.PI_ACCOUNT_PROFILE === "one") {
  await writeFile(process.env.PI_ACCOUNT_SWITCH_REQUEST, JSON.stringify({
    target: "two",
    sessionFile: "/tmp/exact-session.jsonl"
  }), { mode: 0o600 });
}
`,
	);
	await chmod(fakePi, 0o755);

	const launched = await execute(["one"], {
		...env,
		PI_ACCOUNT_PI_BIN: fakePi,
	});
	assert.equal(launched.code, 0, launched.stderr);
	const records = (await readFile(log, "utf8"))
		.trim()
		.split("\n")
		.map(JSON.parse);
	assert.equal(records.length, 2);
	assert.equal(records[0].profile, "one");
	assert.equal(records[1].profile, "two");
	assert.deepEqual(records[1].args.slice(-2), [
		"--session",
		"/tmp/exact-session.jsonl",
	]);
	assert.equal((await readFile(join(home, "current"), "utf8")).trim(), "two");
});
