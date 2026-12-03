#!/usr/bin/env node
// A live contract check for the agent events the formation view depends on.
//
// The engine's own field names are not a public contract: 0.7.4 shipped a bug
// because `tool.call` for an Agent carries no subagent_type at all, while the
// resolved type only appears on `agent.spawn` and `$.agent.list()`. This test
// spawns one real subagent through the real binary and asserts those shapes,
// using a throwaway probe plugin written into a temp dir (nothing here is
// shipped to users).
//
//   node test/live/agent.mjs
//
// Needs the claude binary on PATH, or CLAUDE_BIN. No sign-in, no tokens: the
// endpoint is a local stub and the API key is a placeholder.

import { spawn } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CLAUDE = resolveBinary(process.env.CLAUDE_BIN || 'claude')

function resolveBinary(name) {
  if (process.env.CLAUDE_BIN) {
    return process.env.CLAUDE_BIN
  }
  if (process.platform !== 'win32') {
    return name
  }
  // The npm install is a .cmd shim; spawn() needs the executable behind it.
  const candidates = []
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'))
  }
  candidates.push(path.join(os.homedir(), '.local', 'bin', 'claude.exe'))
  return candidates.find((candidate) => fs.existsSync(candidate)) || name
}

const failures = []
function check(condition, message) {
  if (condition) {
    console.log('  ok   ' + message)
  } else {
    console.log('  FAIL ' + message)
    failures.push(message)
  }
}

const PROBE_MOD = `
// Records what the engine hands a mod for one Agent call.
let seen = 0

function pick(event) {
  const keys = Object.keys(event || {}).sort()
  const wanted = ["tool", "tool_use_id", "subagent_type", "subagentType", "name", "description", "background", "fork", "model"]
  const picked = {}
  for (const key of wanted) {
    if (event && key in event) {
      picked[key] = event[key]
    }
  }
  return { keys, picked }
}

function record($, payload) {
  return $.fs.write("agent-contract.json", JSON.stringify(payload, null, 2))
}

export function register(on) {
  on("tool.call", async ($, e, next) => {
    if (!e || e.tool !== "Agent") {
      return next(e)
    }
    seen += 1
    const before = pick(e)
    const result = await next(e)
    const inner = result && result.result && typeof result.result === "object" ? result.result : null
    await record($, {
      toolcall: before,
      result: {
        keys: inner ? Object.keys(inner).sort() : [],
        agentId: inner ? inner.agentId : "",
        status: inner ? inner.status : "",
      },
    })
    return result
  })

  on("agent.spawn", async ($, e, next) => {
    await $.fs.write("agent-spawn.json", JSON.stringify(pick(e), null, 2))
    return next(e)
  })

  on("turn.complete", async ($, e, next) => {
    const result = await next(e)
    if (seen > 0) {
      const list = await $.agent.list()
      await $.fs.write("agent-list.json", JSON.stringify(Array.isArray(list) ? list : [], null, 2))
    }
    return result
  })
}
`

function writeProbePlugin(dir) {
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'hooks'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'ccx-agent-probe', version: '0.0.0' }, null, 2))
  fs.writeFileSync(path.join(dir, 'hooks', 'hooks.json'), JSON.stringify({ modules: ['./probe.mjs'] }, null, 2))
  fs.writeFileSync(path.join(dir, 'hooks', 'probe.mjs'), PROBE_MOD)
}

async function main() {
  if (!fs.existsSync(CLAUDE) && CLAUDE === 'claude') {
    // Not a path, so let the spawn try PATH; a missing binary shows up as ENOENT.
  }
  console.log('live agent check: ' + CLAUDE + ' against a local endpoint')

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-agent-'))
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccx-agent-cfg-'))
  fs.writeFileSync(path.join(configDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark' }))
  const pluginDir = path.join(work, 'probe-plugin')
  writeProbePlugin(pluginDir)

  let requests = 0
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      requests += 1
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const send = (event, data) => {
        res.write('event: ' + event + '\n')
        res.write('data: ' + JSON.stringify(data) + '\n\n')
      }
      send('message_start', {
        type: 'message_start',
        message: {
          id: 'msg_agent_' + requests,
          type: 'message', role: 'assistant', model: 'claude-sonnet-4-5-20250929',
          content: [], stop_reason: null, stop_sequence: null,
          usage: { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 500, output_tokens: 1 },
        },
      })
      if (requests === 1) {
        // The parent asks for one child, the way models usually do: no subagent_type.
        send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_agent_check', name: 'Agent', input: {} } })
        send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ description: 'check one', prompt: 'Say hi.', name: 'named-child' }) } })
        send('content_block_stop', { type: 'content_block_stop', index: 0 })
        send('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 20 } })
      } else {
        send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
        send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'done.' } })
        send('content_block_stop', { type: 'content_block_stop', index: 0 })
        send('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } })
      }
      send('message_stop', { type: 'message_stop' })
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port

  const env = {
    ...process.env,
    CLAUDE_CONFIG_DIR: configDir,
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + port,
    ANTHROPIC_API_KEY: 'cc-context-live-check-not-a-secret',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  }

  const result = await new Promise((resolve) => {
    const child = spawn(CLAUDE, ['-p', 'spawn one agent', '--plugin-dir', pluginDir], { cwd: work, env })
    let out = ''
    const timer = setTimeout(() => child.kill(), 120000)
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { out += chunk })
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: -1, out: String(error) }) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }) })
  })
  server.close()

  const readJson = (name) => {
    const file = path.join(work, name)
    if (!fs.existsSync(file)) {
      return null
    }
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch (error) {
      return null
    }
  }

  const contract = readJson('agent-contract.json')
  const spawnInfo = readJson('agent-spawn.json')
  const list = readJson('agent-list.json')

  check(result.code === 0, 'the binary ran a turn that spawned an agent (exit ' + result.code + ')')
  check(contract !== null, 'the probe plugin saw the Agent tool call')
  if (contract) {
    const call = contract.toolcall || {}
    const picked = call.picked || {}
    check(picked.tool === 'Agent', 'the call is the Agent tool')
    check(typeof picked.tool_use_id === 'string' && picked.tool_use_id.length > 0, 'the call carries a tool_use_id')
    check(picked.name === 'named-child', 'the call carries the name the caller gave')
    check(call.keys.indexOf('subagent_type') < 0, 'a default call carries no subagent_type (this is why the type must come from agent.spawn)')
    check(typeof contract.result.agentId === 'string' && contract.result.agentId.length > 0, 'the result carries the agentId')
    check(typeof contract.result.status === 'string' && contract.result.status.length > 0, 'the result carries a status')
  }

  check(spawnInfo !== null, 'the engine fired agent.spawn')
  if (spawnInfo) {
    const picked = spawnInfo.picked || {}
    check(typeof picked.subagentType === 'string' && picked.subagentType.length > 0, 'agent.spawn resolves a subagentType (' + picked.subagentType + ')')
    check(picked.name === 'named-child', 'agent.spawn carries the name')
    check(contract !== null && picked.tool_use_id === contract.toolcall.picked.tool_use_id, 'agent.spawn and the call share one tool_use_id')
  }

  check(Array.isArray(list) && list.length > 0, 'the host lists the subagent it started')
  if (Array.isArray(list) && list.length > 0) {
    const entry = list[0]
    check(typeof entry.name === 'string' && entry.name.length > 0, 'the list entry carries the name (' + entry.name + ')')
    check(typeof entry.type === 'string' && entry.type.length > 0, 'the list entry carries a type (' + entry.type + ')')
    check(typeof entry.label === 'string' || typeof entry.description === 'string', 'the list entry carries a label or description')
  }

  if (failures.length > 0) {
    console.log('live agent check failed: ' + failures.length)
    console.log('work dir kept for inspection: ' + work)
    process.exit(1)
  }
  console.log('live agent check passed')
  fs.rmSync(work, { recursive: true, force: true })
  fs.rmSync(configDir, { recursive: true, force: true })
}

main().catch((error) => {
  console.error('live agent check error: ' + (error && error.message ? error.message : error))
  process.exit(1)
})