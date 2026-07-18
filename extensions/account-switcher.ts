import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
	ExtensionAPI,
	ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";

const PROFILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

async function availableProfiles(home: string): Promise<string[]> {
	const profilesDir = join(home, "profiles");
	const entries = await readdir(profilesDir, { withFileTypes: true });
	const profiles: string[] = [];
	for (const entry of entries) {
		if (entry.isDirectory() && PROFILE_PATTERN.test(entry.name))
			profiles.push(entry.name);
	}
	return profiles.sort((left, right) => left.localeCompare(right));
}

async function chooseTarget(
	requested: string,
	current: string,
	home: string,
	ctx: ExtensionCommandContext,
): Promise<string | undefined> {
	const profiles = await availableProfiles(home);
	if (requested) {
		if (!profiles.includes(requested)) {
			ctx.ui.notify(`Unknown account profile: ${requested}`, "error");
			return undefined;
		}
		return requested;
	}

	const alternatives = profiles.filter((name) => name !== current);
	if (alternatives.length === 0) {
		ctx.ui.notify("No other account profiles are configured.", "warning");
		return undefined;
	}
	if (alternatives.length === 1) return alternatives[0];
	return ctx.ui.select("Switch Pi account:", alternatives);
}

export default function accountSwitcher(pi: ExtensionAPI) {
	const current = process.env.PI_ACCOUNT_PROFILE;
	const home = process.env.PI_ACCOUNT_SWITCH_HOME;
	const requestPath = process.env.PI_ACCOUNT_SWITCH_REQUEST;

	pi.registerCommand("account", {
		description: "Show the active Pi account profile",
		handler: async (_args, ctx) => {
			if (!current || !home) {
				ctx.ui.notify(
					"Account switching is inactive. Launch Pi with pi-primary or " +
						"pi-secondary.",
					"warning",
				);
				return;
			}
			try {
				const profiles = await availableProfiles(home);
				ctx.ui.notify(
					`Active account: ${current} (${profiles.join(", ")})`,
					"info",
				);
			} catch (error) {
				ctx.ui.notify(
					`Could not read account profiles: ${String(error)}`,
					"error",
				);
			}
		},
	});

	pi.registerCommand("swap", {
		description: "Switch OAuth account profile and resume this session",
		handler: async (args, ctx) => {
			if (!current || !home || !requestPath) {
				ctx.ui.notify(
					"Launch Pi using pi-primary or pi-secondary before " + "using /swap.",
					"error",
				);
				return;
			}

			try {
				const requested = args.trim();
				if (requested && !PROFILE_PATTERN.test(requested)) {
					ctx.ui.notify("Invalid profile name.", "error");
					return;
				}
				const target = await chooseTarget(requested, current, home, ctx);
				if (!target || target === current) return;

				const sessionFile = ctx.sessionManager.getSessionFile();
				await mkdir(dirname(requestPath), { recursive: true, mode: 0o700 });
				const tempPath = `${requestPath}.${process.pid}.tmp`;
				await writeFile(
					tempPath,
					JSON.stringify({
						target,
						sessionFile,
						cwd: ctx.cwd,
						requestedAt: Date.now(),
					}),
					{ mode: 0o600 },
				);
				await rename(tempPath, requestPath);

				ctx.ui.notify(`Switching account: ${current} → ${target}`, "info");
				ctx.shutdown();
			} catch (error) {
				ctx.ui.notify(`Account switch failed: ${String(error)}`, "error");
			}
		},
	});

	pi.on("session_start", (_event, ctx) => {
		if (current) {
			ctx.ui.setStatus(
				"account-switcher",
				ctx.ui.theme.fg("accent", `account:${current}`),
			);
		}
	});

	pi.on("session_shutdown", (_event, ctx) => {
		ctx.ui.setStatus("account-switcher", undefined);
	});
}
