#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const gatewayPort = 18789;
const uiPort = 5173;
const stateDir = process.env.OPENCLAW_STATE_DIR?.trim() || path.join(os.homedir(), ".openclaw");
const configPath =
  process.env.OPENCLAW_CONFIG_PATH?.trim() || path.join(stateDir, "openclaw.json");

async function parseConfig(raw) {
  try {
    return JSON.parse(raw);
  } catch (jsonErr) {
    try {
      const { default: JSON5 } = await import("json5");
      return JSON5.parse(raw);
    } catch (json5Err) {
      const detail = `${String(jsonErr)}; ${String(json5Err)}`;
      throw new Error(`Unable to parse existing config as JSON or JSON5 (${detail})`);
    }
  }
}

function codespaceOrigin(port) {
  const name = process.env.CODESPACE_NAME?.trim();
  const domain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN?.trim();
  if (!name || !domain) {
    return null;
  }
  return `https://${name}-${port}.${domain}`;
}

function buildAllowedOrigins() {
  return new Set([
    `http://localhost:${gatewayPort}`,
    `http://127.0.0.1:${gatewayPort}`,
    codespaceOrigin(gatewayPort),
    codespaceOrigin(uiPort),
  ].filter(Boolean));
}

function hasUsableGatewayAuth(auth) {
  if (!auth || typeof auth !== "object") {
    return false;
  }
  if (auth.mode === "trusted-proxy") {
    return true;
  }
  if (auth.mode === "password") {
    return typeof auth.password === "string" && auth.password.trim().length > 0;
  }
  if (auth.mode === "token" || auth.mode === undefined) {
    return typeof auth.token === "string" && auth.token.trim().length > 0;
  }
  return false;
}

function mergeCodespacesConfig(existing = {}) {
  const gateway = existing.gateway && typeof existing.gateway === "object" ? existing.gateway : {};
  const controlUi =
    gateway.controlUi && typeof gateway.controlUi === "object" ? gateway.controlUi : {};
  const allowedOrigins = new Set(
    Array.isArray(controlUi.allowedOrigins)
      ? controlUi.allowedOrigins.filter((origin) => typeof origin === "string" && origin.trim())
      : [],
  );
  for (const origin of buildAllowedOrigins()) {
    allowedOrigins.add(origin);
  }

  const auth = hasUsableGatewayAuth(gateway.auth)
    ? gateway.auth
    : {
        mode: "token",
        token: randomBytes(24).toString("base64url"),
      };

  return {
    ...existing,
    gateway: {
      ...gateway,
      mode: "local",
      bind: "lan",
      port: typeof gateway.port === "number" && gateway.port > 0 ? gateway.port : gatewayPort,
      auth,
      controlUi: {
        ...controlUi,
        allowedOrigins: [...allowedOrigins],
      },
    },
    agents:
      existing.agents && typeof existing.agents === "object"
        ? existing.agents
        : {
            defaults: {
              workspace: "~/.openclaw/workspace",
              skipBootstrap: true,
            },
            list: [
              {
                id: "codespaces",
                default: true,
                workspace: "~/.openclaw/workspace",
                identity: {
                  name: "Codespaces",
                  theme: "cloud development",
                },
              },
            ],
          },
  };
}

function buildConfig() {
  return mergeCodespacesConfig({
    agents: {
      defaults: {
        workspace: "~/.openclaw/workspace",
        skipBootstrap: true,
      },
      list: [
        {
          id: "codespaces",
          default: true,
          workspace: "~/.openclaw/workspace",
          identity: {
            name: "Codespaces",
            theme: "cloud development",
          },
        },
      ],
    },
  });
}

async function main() {
  if (process.env.CODESPACES !== "true" && !process.argv.includes("--force")) {
    console.log("Codespaces setup skipped: CODESPACES=true is not set.");
    return;
  }

  await fs.promises.mkdir(path.dirname(configPath), { recursive: true });
  await fs.promises.mkdir(path.join(stateDir, "workspace"), { recursive: true });

  const configExists = fs.existsSync(configPath);
  const config =
    configExists && !process.argv.includes("--reset")
      ? mergeCodespacesConfig(await parseConfig(await fs.promises.readFile(configPath, "utf8")))
      : buildConfig();

  if (configExists && !process.argv.includes("--reset")) {
    await fs.promises.copyFile(configPath, `${configPath}.bak`);
  }

  await fs.promises.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, {
    mode: 0o600,
  });

  const backupNote = configExists ? " (backup: openclaw.json.bak)" : "";
  console.log(`Codespaces config ready: ${configPath}${backupNote}`);
  console.log(`Gateway: ${codespaceOrigin(gatewayPort) ?? `http://localhost:${gatewayPort}`}`);
}

await main();
