#!/usr/bin/env node

import { constants as fsConstants } from "node:fs";
import {
	access,
	chmod,
	copyFile,
	lstat,
	mkdir,
	readFile,
	readdir,
	rename,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import lockfile from "proper-lockfile";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXTENSION_PATH = join(PACKAGE_ROOT, "extensions", "account-switcher.ts");
const BASE_AGENT_DIR = resolve(
	process.env.PI_ACCOUNT_BASE_DIR || join(homedir(), ".pi", "agent"),
);
const SWITCH_HOME = resolve(
	process.env.PI_ACCOUNT_SWITCH_HOME ||
		join(homedir(), ".pi", "account-switcher"),
);
const PROFILES_DIR = join(SWITCH_HOME, "profiles");
const CURRENT_FILE = join(SWITCH_HOME, "current");
const REQUESTS_DIR = join(SWITCH_HOME, "requests");
const SHARED_AUTH_FILE = join(SWITCH_HOME, "shared-auth.json");
const SHARED_AUTH_LOCK = join(SWITCH_HOME, "shared-auth.lock");
const PI_BIN = process.env.PI_ACCOUNT_PI_BIN || "pi";
const PROFILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHARED_ENTRIES = [
	"settings.json",
	"models.json",
	"models-store.json",
	"keybindings.json",
	"trust.json",
	"AGENTS.md",
	"SYSTEM.md",
	"APPEND_SYSTEM.md",
	"extensions",
	"skills",
	"prompts",
	"themes",
	"npm",
	"git",
];

async function exists(path) {
	try {
		await access(path, fsConstants.F_OK);
		return true;
	} catch {
		return false;
	}
}

function assertProfileName(name) {
	if (!PROFILE_PATTERN.test(name || "")) {
		throw new Error(
			`Invalid profile name: ${JSON.stringify(name)}. Use letters, numbers, dot, dash, or underscore.`,
		);
	}
	return name;
}

async function ensureStore() {
	await mkdir(PROFILES_DIR, { recursive: true, mode: 0o700 });
	await mkdir(REQUESTS_DIR, { recursive: true, mode: 0o700 });
	await chmod(SWITCH_HOME, 0o700).catch(() => {});
	await chmod(PROFILES_DIR, 0o700).catch(() => {});
	await chmod(REQUESTS_DIR, 0o700).catch(() => {});
}

async function linkSharedConfig(profileDir) {
	for (const entry of SHARED_ENTRIES) {
		const source = join(BASE_AGENT_DIR, entry);
		const target = join(profileDir, entry);
		if (!(await exists(source)) || (await exists(target))) continue;
		const sourceStat = await lstat(source);
		await symlink(source, target, sourceStat.isDirectory() ? "dir" : "file");
	}
}

async function ensureProfile(name) {
	assertProfileName(name);
	await ensureStore();
	const profileDir = join(PROFILES_DIR, name);
	await mkdir(profileDir, { recursive: true, mode: 0o700 });
	await chmod(profileDir, 0o700).catch(() => {});
	await linkSharedConfig(profileDir);
	return profileDir;
}

async function readJsonObject(path) {
	try {
		const value = JSON.parse(await readFile(path, "utf8"));
		if (!value || typeof value !== "object" || Array.isArray(value)) {
			throw new Error("root value is not an object");
		}
		return value;
	} catch (error) {
		throw new Error(
			`Could not read valid authentication JSON from ${path}: ${String(error)}`,
		);
	}
}

async function writePrivateJson(path, value) {
	const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
	await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
	await rename(temp, path);
	await chmod(path, 0o600);
}

async function withSharedAuthLock(action) {
	await ensureStore();
	const release = await lockfile.lock(SWITCH_HOME, {
		lockfilePath: SHARED_AUTH_LOCK,
		stale: 10_000,
		retries: { retries: 40, factor: 1, minTimeout: 50, maxTimeout: 50 },
	});
	try {
		return await action();
	} finally {
		await release();
	}
}

async function syncProfileFromShared(profileDir) {
	await withSharedAuthLock(async () => {
		const profileAuthPath = join(profileDir, "auth.json");
		const profileAuth = (await exists(profileAuthPath))
			? await readJsonObject(profileAuthPath)
			: {};

		if (!(await exists(SHARED_AUTH_FILE))) {
			const initialShared = Object.hasOwn(profileAuth, "xai")
				? { xai: profileAuth.xai }
				: {};
			await writePrivateJson(SHARED_AUTH_FILE, initialShared);
			return;
		}

		const sharedAuth = await readJsonObject(SHARED_AUTH_FILE);
		if (Object.hasOwn(sharedAuth, "xai")) profileAuth.xai = sharedAuth.xai;
		else delete profileAuth.xai;
		await writePrivateJson(profileAuthPath, profileAuth);
	});
}

async function syncSharedFromProfile(profileDir) {
	await withSharedAuthLock(async () => {
		const profileAuthPath = join(profileDir, "auth.json");
		const profileAuth = (await exists(profileAuthPath))
			? await readJsonObject(profileAuthPath)
			: {};
		const sharedAuth = Object.hasOwn(profileAuth, "xai")
			? { xai: profileAuth.xai }
			: {};
		await writePrivateJson(SHARED_AUTH_FILE, sharedAuth);
	});
}

async function listProfiles() {
	await ensureStore();
	const entries = await readdir(PROFILES_DIR, { withFileTypes: true });
	const profiles = [];
	for (const entry of entries) {
		if (entry.isDirectory()) profiles.push(entry.name);
	}
	return profiles.sort((left, right) => left.localeCompare(right));
}

async function readCurrentProfile() {
	try {
		const name = (await readFile(CURRENT_FILE, "utf8")).trim();
		return PROFILE_PATTERN.test(name) ? name : undefined;
	} catch {
		return undefined;
	}
}

async function writeCurrentProfile(name) {
	assertProfileName(name);
	await ensureStore();
	const temp = `${CURRENT_FILE}.${process.pid}.tmp`;
	await writeFile(temp, `${name}\n`, { mode: 0o600 });
	await rename(temp, CURRENT_FILE);
}

async function initialize(names) {
	const requested = names.length ? names : ["primary", "secondary"];
	const unique = [...new Set(requested.map(assertProfileName))];
	if (unique.length < 2)
		throw new Error("Initialize at least two differently named profiles.");

	const dirs = new Map();
	for (const name of unique) dirs.set(name, await ensureProfile(name));

	const sourceAuth = join(BASE_AGENT_DIR, "auth.json");
	const firstAuth = join(dirs.get(unique[0]), "auth.json");
	let imported = false;
	if ((await exists(sourceAuth)) && !(await exists(firstAuth))) {
		await copyFile(sourceAuth, firstAuth, fsConstants.COPYFILE_EXCL);
		await chmod(firstAuth, 0o600);
		imported = true;
	}

	await syncSharedFromProfile(dirs.get(unique[0]));
	await writeCurrentProfile(unique[0]);
	console.log(`Created profiles: ${unique.join(", ")}`);
	console.log(
		imported
			? `Imported the existing Pi login into ${unique[0]} without inspecting it.`
			: `No login was imported into ${unique[0]} (it may already have one).`,
	);
	console.log(
		`\nNext: run \`pi-account ${unique[1]}\`, then use /login in Pi for the other account.`,
	);
}

function run(command, args, env = process.env) {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(command, args, { stdio: "inherit", env });
		child.once("error", reject);
		child.once("exit", (code, signal) =>
			resolvePromise({ code: code ?? 1, signal }),
		);
	});
}

async function readSwapRequest(path) {
	try {
		const request = JSON.parse(await readFile(path, "utf8"));
		if (!request || typeof request.target !== "string") return undefined;
		assertProfileName(request.target);
		return request;
	} catch {
		return undefined;
	} finally {
		await rm(path, { force: true }).catch(() => {});
	}
}

async function launch(initialProfile, piArgs) {
	let profile = assertProfileName(initialProfile);
	let args = [...piArgs];
	const requestFile = join(REQUESTS_DIR, `${process.pid}.json`);

	for (;;) {
		const profileDir = await ensureProfile(profile);
		await syncProfileFromShared(profileDir);
		await writeCurrentProfile(profile);
		await rm(requestFile, { force: true });

		const env = {
			...process.env,
			PI_CODING_AGENT_DIR: profileDir,
			PI_CODING_AGENT_SESSION_DIR: join(BASE_AGENT_DIR, "sessions"),
			PI_ACCOUNT_PROFILE: profile,
			PI_ACCOUNT_SWITCH_HOME: SWITCH_HOME,
			PI_ACCOUNT_SWITCH_REQUEST: requestFile,
		};

		const result = await run(PI_BIN, ["-e", EXTENSION_PATH, ...args], env);
		await syncSharedFromProfile(profileDir);
		const request = await readSwapRequest(requestFile);
		if (!request) return result.code;

		const profiles = await listProfiles();
		if (!profiles.includes(request.target)) {
			console.error(`Swap target no longer exists: ${request.target}`);
			return 1;
		}

		profile = request.target;
		args = request.sessionFile ? ["--session", request.sessionFile] : ["-c"];
		console.log(`\nSwitching to Pi account profile: ${profile}\n`);
	}
}

function usage() {
	console.log(`pi-account — isolated OAuth profiles for Pi

Usage:
  pi-account init [profile-a profile-b ...]
  pi-account add <profile>
  pi-account list
  pi-account use <profile>
  pi-account login <profile>
  pi-account update
  pi-account [profile] [-- <pi arguments...>]

Inside Pi:
  /swap              Select another account and resume this session
  /swap <profile>    Switch directly
  /account           Show the active account profile

Examples:
  pi-account init personal work
  pi-account work
  pi-account personal -- --model gpt-5.4
`);
}

async function main(argv) {
	await ensureStore();
	const [command, ...rest] = argv;

	if (command === "help" || command === "--help" || command === "-h") {
		usage();
		return 0;
	}
	if (command === "init") {
		await initialize(rest);
		return 0;
	}
	if (command === "add") {
		if (rest.length !== 1) throw new Error("Usage: pi-account add <profile>");
		await ensureProfile(rest[0]);
		console.log(`Created profile ${rest[0]}. Launch it and use /login.`);
		return 0;
	}
	if (command === "list") {
		const current = await readCurrentProfile();
		const profiles = await listProfiles();
		if (!profiles.length) console.log("No profiles. Run: pi-account init");
		for (const profile of profiles)
			console.log(`${profile === current ? "*" : " "} ${profile}`);
		return 0;
	}
	if (command === "use") {
		if (rest.length !== 1) throw new Error("Usage: pi-account use <profile>");
		const profiles = await listProfiles();
		if (!profiles.includes(rest[0]))
			throw new Error(`Unknown profile: ${rest[0]}`);
		await writeCurrentProfile(rest[0]);
		console.log(`Default profile: ${rest[0]}`);
		return 0;
	}
	if (command === "update") {
		const result = await run(PI_BIN, ["update", "--self"]);
		return result.code;
	}
	if (command === "login") {
		if (rest.length !== 1) throw new Error("Usage: pi-account login <profile>");
		console.log(
			`Launching ${rest[0]}. Run /login, then quit when authentication succeeds.`,
		);
		return launch(rest[0], []);
	}

	const profiles = await listProfiles();
	if (!profiles.length) {
		console.error("No profiles configured. Run: pi-account init");
		return 1;
	}

	let profile;
	let piArgs;
	if (command && profiles.includes(command)) {
		profile = command;
		piArgs = rest[0] === "--" ? rest.slice(1) : rest;
	} else {
		profile = (await readCurrentProfile()) || profiles[0];
		const allArgs = command ? [command, ...rest] : rest;
		piArgs = allArgs[0] === "--" ? allArgs.slice(1) : allArgs;
	}
	return launch(profile, piArgs);
}

main(process.argv.slice(2))
	.then((code) => {
		process.exitCode = code;
	})
	.catch((error) => {
		console.error(
			`pi-account: ${error instanceof Error ? error.message : String(error)}`,
		);
		process.exitCode = 1;
	});
