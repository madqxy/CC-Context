// The Node status line has to produce the same shape as the bash template,
// without jq, and stay quiet when the host has nothing to say.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCRIPT = path.join(ROOT, "scripts", "statusline-command.mjs");

function run(input) {
  return spawnSync(process.execPath, [SCRIPT], { input: input, encoding: "utf8", cwd: ROOT, timeout: 10000 });
}

test("prints directory, model, context and cache", () => {
  const payload = {
    model: { display_name: "Opus" },
    workspace: { current_dir: "E:\\AICoder\\CC-Context" },
    context_window: { used_percentage: 42, total_input_tokens: 84000, context_window_size: 200000 },
    prompt_cache: { hit_ratio: 0.91 },
  };
  const result = run(JSON.stringify(payload));
  assert.equal(result.status, 0);
  assert.match(result.stdout, /CC-Context/);
  assert.match(result.stdout, /Opus/);
  assert.match(result.stdout, /42%/);
  assert.match(result.stdout, /84k\/200k/);
  assert.match(result.stdout, /cache 91%/);
  assert.ok(result.stdout.includes("\u001b["), "real escape sequences, not literal backslashes");
});

test("degrades to directory and model before the first response", () => {
  const result = run(JSON.stringify({ model: { display_name: "Sonnet" }, workspace: { current_dir: "/tmp/demo" } }));
  assert.equal(result.status, 0);
  assert.match(result.stdout, /demo/);
  assert.match(result.stdout, /Sonnet/);
  assert.doesNotMatch(result.stdout, /%/);
});

test("stays silent on empty or malformed input", () => {
  assert.equal(run("").stdout, "");
  assert.equal(run("not json").stdout, "");
  assert.equal(run("[]").stdout, "");
});