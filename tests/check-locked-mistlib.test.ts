import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const script = join(__dirname, '..', 'scripts', 'check-locked-mistlib.mjs')
const ENGINE = '@tik-choco/mistlib'
const WRAPPER = '@tik-choco/mistlib-web'

function project(locked: Record<string, string>, installed: Record<string, string>) {
  const root = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'locked-mistlib-'))
  const packages: Record<string, { version: string }> = { '': { version: '0.0.0' } }
  for (const [name, version] of Object.entries(locked)) packages[`node_modules/${name}`] = { version }
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }))
  for (const [name, version] of Object.entries(installed)) {
    mkdirSync(join(root, 'node_modules', name), { recursive: true })
    writeFileSync(join(root, 'node_modules', name, 'package.json'), JSON.stringify({ name, version }))
  }
  return root
}

const run = (root: string) => spawnSync(process.execPath, [script, root], { encoding: 'utf8' })

describe('check-locked-mistlib', () => {
  const pins = { [ENGINE]: '0.7.3-beta.6', [WRAPPER]: '0.3.1-beta.5' }

  it('passes when the installed mistlib matches the lockfile', () => {
    const result = run(project(pins, pins))
    expect(result.status).toBe(0)
  })

  it('fails when an older npm latest replaced the pinned pre-release', () => {
    const result = run(project(pins, { [ENGINE]: '0.7.1', [WRAPPER]: '0.3.0' }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`${ENGINE} installed 0.7.1 but package-lock.json pins 0.7.3-beta.6`)
    expect(result.stderr).toContain(`${WRAPPER} installed 0.3.0`)
  })

  it('fails when a package is missing or unpinned', () => {
    const result = run(project({ [ENGINE]: '0.7.3-beta.6' }, { [WRAPPER]: '0.3.1-beta.5' }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`${ENGINE} installed (missing)`)
    expect(result.stderr).toContain(`${WRAPPER} is not pinned`)
  })

  it('passes for this repository after npm ci', () => {
    expect(run(join(__dirname, '..')).status).toBe(0)
  })
})
