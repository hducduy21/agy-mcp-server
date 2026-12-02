#!/usr/bin/env node
import { spawn } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const AGY_BIN = process.env.AGY_BIN || "agy";
const DEFAULT_TIMEOUT_S = Number(process.env.AGY_TIMEOUT_S || 600);
// Opt-in: auto-approve every tool permission the agy agent requests.
const ALLOW_SKIP_PERMISSIONS = process.env.AGY_ALLOW_SKIP_PERMISSIONS === "1";

/** Run agy with args; resolves {code, stdout, stderr, timedOut}. Never throws on non-zero exit. */
function runAgy(args, { cwd, timeoutS } = {}) {
  return new Promise((resolve) => {
    const child = spawn(AGY_BIN, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "", timedOut = false;
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const timer = timeoutS
      ? setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, timeoutS * 1000)
      : null;
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + String(e), timedOut });
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

const text = (t, isError = false) => ({
  content: [{ type: "text", text: t }],
  ...(isError ? { isError: true } : {}),
});

const server = new McpServer({ name: "agy-mcp-server", version: "0.1.0" });

server.registerTool(
  "agy_run",
  {
    title: "Run Antigravity agent",
    description:
      "Send a prompt to the Antigravity CLI (agy) in non-interactive print mode and wait for the turn to finish. " +
      "Returns the agent's response plus conversation_id; pass that conversation_id (or continue_last) in a later call to keep context. " +
      "The agent works inside `cwd` and may edit files there.",
    inputSchema: {
      prompt: z.string().describe("Task or question for the Antigravity agent"),
      cwd: z.string().optional().describe("Absolute working directory / workspace for the agent (default: server cwd)"),
      conversation_id: z.string().optional().describe("Resume this conversation (from a previous agy_run result)"),
      continue_last: z.boolean().optional().describe("Continue the most recent conversation"),
      model: z.string().optional().describe("Model id, see agy_list_models"),
      agent: z.string().optional().describe("Agent name, see agy_list_agents"),
      mode: z.enum(["accept-edits", "auto", "plan"]).optional().describe("Execution mode"),
      effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional().describe("Reasoning effort"),
      project: z.string().optional().describe("Project ID or name"),
      add_dirs: z.array(z.string()).optional().describe("Extra directories to add to the workspace"),
      json_schema: z.string().optional().describe("JSON schema string/path to enforce structured final output"),
      sandbox: z.boolean().optional().describe("Run with terminal sandbox restrictions"),
      skip_permissions: z.boolean().optional()
        .describe("Auto-approve all tool permissions. Only honored if server started with AGY_ALLOW_SKIP_PERMISSIONS=1"),
      timeout_s: z.number().int().positive().optional().describe(`Kill after this many seconds (default ${DEFAULT_TIMEOUT_S})`),
    },
  },
  async (a) => {
    const args = ["-p", a.prompt, "--output-format", "json"];
    if (a.conversation_id) args.push("--conversation", a.conversation_id);
    else if (a.continue_last) args.push("--continue");
    if (a.model) args.push("--model", a.model);
    if (a.agent) args.push("--agent", a.agent);
    if (a.mode) args.push("--mode", a.mode);
    if (a.effort) args.push("--effort", a.effort);
    if (a.project) args.push("--project", a.project);
    for (const d of a.add_dirs ?? []) args.push("--add-dir", d);
    if (a.json_schema) args.push("--json-schema", a.json_schema);
    if (a.sandbox) args.push("--sandbox");
    let note = "";
    if (a.skip_permissions) {
      if (ALLOW_SKIP_PERMISSIONS) args.push("--dangerously-skip-permissions");
      else note = "\n[note: skip_permissions ignored; start the server with AGY_ALLOW_SKIP_PERMISSIONS=1 to enable]";
    }

    const r = await runAgy(args, { cwd: a.cwd, timeoutS: a.timeout_s ?? DEFAULT_TIMEOUT_S });
    if (r.timedOut) return text(`agy timed out.\n${r.stdout}${r.stderr}`, true);
    try {
      const j = JSON.parse(r.stdout);
      const ok = j.status === "SUCCESS" && r.code === 0;
      const meta = `\n\n---\nconversation_id: ${j.conversation_id}\nstatus: ${j.status}\nduration_s: ${j.duration_seconds}\nturns: ${j.num_turns}${note}`;
      return text((j.response ?? JSON.stringify(j)) + meta, !ok);
    } catch {
      return text(`agy exited ${r.code}\n${r.stdout}\n${r.stderr}`.trim(), r.code !== 0);
    }
  }
);

server.registerTool(
  "agy_list_conversations",
  {
    title: "List agy conversations",
    description: "List saved Antigravity conversations (id, size, modified, status, title).",
    inputSchema: {
      limit: z.number().int().min(0).optional().describe("Max rows, 0 for all (default 20)"),
      sort: z.enum(["size", "age"]).optional(),
    },
  },
  async ({ limit, sort }) => {
    const args = ["conversations", "list"];
    if (limit !== undefined) args.push("--limit", String(limit));
    if (sort) args.push("--sort", sort);
    const r = await runAgy(args, { timeoutS: 60 });
    return text((r.stdout || r.stderr).trim(), r.code !== 0);
  }
);

server.registerTool(
  "agy_list_models",
  { title: "List agy models", description: "List model ids usable with agy_run.model.", inputSchema: {} },
  async () => {
    const r = await runAgy(["models"], { timeoutS: 60 });
    return text((r.stdout || r.stderr).trim(), r.code !== 0);
  }
);

server.registerTool(
  "agy_list_agents",
  { title: "List agy agents", description: "List agent names usable with agy_run.agent.", inputSchema: {} },
  async () => {
    const r = await runAgy(["agents"], { timeoutS: 60 });
    return text((r.stdout || r.stderr).trim(), r.code !== 0);
  }
);

/** Run a slash command (e.g. /usage) in print mode; no model turn is consumed. */
async function runSlash(cmd) {
  const r = await runAgy(["-p", cmd, "--output-format", "json"], { cwd: process.cwd(), timeoutS: 60 });
  try {
    return { ok: r.code === 0, json: JSON.parse(r.stdout) };
  } catch {
    return { ok: false, raw: (r.stdout + r.stderr).trim() };
  }
}

server.registerTool(
  "agy_usage",
  {
    title: "Check agy usage / quota remaining",
    description:
      "Show remaining Antigravity quota per model group (Gemini; Claude and GPT): weekly and 5-hour limits as a percentage remaining, " +
      "with reset times, plus remaining AI credits. Costs no model tokens. Check this before launching big agy_run tasks, " +
      "and pick a model from a group that still has quota.",
    inputSchema: {},
  },
  async () => {
    const [u, c] = await Promise.all([runSlash("/usage"), runSlash("/credits")]);
    if (!u.json?.command?.data) return text(`Could not read usage.\n${u.raw ?? JSON.stringify(u.json)}`, true);
    const lines = [];
    const now = Date.now();
    for (const g of u.json.command.data.groups ?? []) {
      lines.push(`${g.name}`);
      lines.push(`  models: ${g.description.replace(/^Models within this group:\s*/, "")}`);
      for (const b of g.buckets) {
        if (b.disabled) { lines.push(`  ${b.window}: n/a (not applicable right now)`); continue; }
        const pct = Math.round(b.remaining_fraction * 1000) / 10;
        let reset = "";
        if (b.reset_time) {
          const mins = Math.max(0, Math.round((Date.parse(b.reset_time) - now) / 60000));
          reset = `, resets in ${Math.floor(mins / 60)}h ${mins % 60}m (${b.reset_time})`;
        }
        lines.push(`  ${b.window}: ${pct}% remaining${reset}${b.remaining_fraction === 0 ? "  ** EXHAUSTED **" : ""}`);
      }
    }
    const cr = c.json?.command?.data;
    if (cr) lines.push(`\nAI credits remaining: ${cr.remaining_credits} (upgrade: ${cr.upgrade_uri})`);
    return text(lines.join("\n"));
  }
);

await server.connect(new StdioServerTransport());
