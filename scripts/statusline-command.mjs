#!/usr/bin/env node
// CC-Context companion: the same numbers as the band, on Claude Code's own
// status row — without jq, so it also works on Windows.
//
// Install (settings.json):
//   "statusLine": { "type": "command", "command": "node \"$HOME/.claude/statusline-command.mjs\"" }
//
// The host hands the script this JSON on stdin (the same source /context uses);
// nothing here depends on the mod. Output:
//
//   CC-Context (main) · Opus · 42% 84k/200k · cache 91%
//
// Every segment is optional: before the first API response the script prints
// just the directory and the model.

import { execFileSync } from 'node:child_process'
import path from 'node:path'

const ESC = '\u001b'
const dim = (text) => ESC + '[2m' + text + ESC + '[0m'
const cyan = (text) => ESC + '[1;36m' + text + ESC + '[0m'

function readStdin() {
  return new Promise((resolve) => {
    let data = ''
    if (process.stdin.isTTY) {
      resolve('')
      return
    }
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => { data += chunk })
    process.stdin.on('end', () => resolve(data))
    process.stdin.on('error', () => resolve(''))
  })
}

function short(value) {
  const n = Math.max(0, Math.round(Number(value) || 0))
  if (n >= 1_000_000) {
    const v = n / 1_000_000
    return (v === Math.trunc(v) ? String(v) : v.toFixed(1)) + 'M'
  }
  if (n >= 1000) {
    const v = n / 1000
    return (v === Math.trunc(v) ? String(v) : v.toFixed(1)) + 'k'
  }
  return String(n)
}

function branchOf(dir) {
  try {
    const branch = execFileSync('git', ['-C', dir, '--no-optional-locks', 'branch', '--show-current'], {
      encoding: 'utf8',
      timeout: 800,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return branch
  } catch (error) {
    return ''
  }
}

function ramp(percent) {
  if (percent >= 90) return ESC + '[1;31m'
  if (percent >= 75) return ESC + '[1;35m'
  if (percent >= 50) return ESC + '[1;33m'
  return ESC + '[1;32m'
}

async function main() {
  const raw = await readStdin()
  if (!raw.trim()) {
    return
  }
  let data
  try {
    data = JSON.parse(raw)
  } catch (error) {
    return
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return
  }

  const dir = String((data.workspace && data.workspace.current_dir) || data.cwd || '')
  const model = String((data.model && data.model.display_name) || '')
  const context = data.context_window || {}
  const percent = typeof context.used_percentage === 'number' ? Math.floor(context.used_percentage) : null
  const used = typeof context.total_input_tokens === 'number' ? context.total_input_tokens : null
  const size = typeof context.context_window_size === 'number' ? context.context_window_size : null
  const cache = data.prompt_cache && typeof data.prompt_cache.hit_ratio === 'number'
    ? Math.floor(data.prompt_cache.hit_ratio * 100)
    : null

  const segments = []
  const branch = dir ? branchOf(dir) : ''

  let head = dir ? dim(path.basename(dir)) : ''
  if (branch) {
    head += dim(' (') + dim(branch) + dim(')')
  }
  if (head) {
    segments.push(head)
  }
  if (model) {
    segments.push(cyan(model))
  }
  if (percent !== null && used !== null && size !== null) {
    segments.push(ramp(percent) + percent + '%' + ESC + '[0m' + dim(' ' + short(used) + '/' + short(size)))
    if (cache !== null) {
      segments.push(dim('cache ' + cache + '%'))
    }
  }
  process.stdout.write(segments.filter(Boolean).join(dim(' · ')))
}

main().catch(() => {
  // A status line that throws prints nothing, which is better than a stack trace
  // on the user's status row.
})