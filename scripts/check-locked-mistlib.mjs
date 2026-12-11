// Used by .github/workflows/deploy.yml after `npm ci`. Fails the deploy unless
// the installed mistlib engine and web wrapper are exactly the versions pinned
// in package-lock.json, i.e. the combination the tests and browser checks ran
// against. Deploys used to reinstall mistlib-web@latest, and npm's `latest`
// can trail the pinned pre-releases (wrapper 0.3.0 / engine 0.7.1 versus
// 0.3.1-beta.5 / 0.7.3-beta.6), which silently shipped an older engine in
// other TC apps. Update mistlib with a package-lock.json commit instead.
//
// Usage: node scripts/check-locked-mistlib.mjs [projectRoot]
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const MISTLIB_PACKAGES = ['@tik-choco/mistlib', '@tik-choco/mistlib-web']

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** Returns one message per package whose installed version differs from the lockfile. */
export function findMistlibMismatches(root) {
  const lock = readJson(join(root, 'package-lock.json'))
  const problems = []
  for (const name of MISTLIB_PACKAGES) {
    const locked = lock.packages?.[`node_modules/${name}`]?.version
    let installed
    try {
      installed = readJson(join(root, 'node_modules', name, 'package.json')).version
    } catch {
      installed = undefined
    }
    if (!locked) problems.push(`${name} is not pinned in package-lock.json`)
    else if (installed !== locked) problems.push(`${name} installed ${installed ?? '(missing)'} but package-lock.json pins ${locked}`)
    else console.log(`${name} ${installed} (matches package-lock.json)`)
  }
  return problems
}

if (import.meta.url === `file://${resolve(process.argv[1] ?? '')}`) {
  const problems = findMistlibMismatches(resolve(process.argv[2] ?? '.'))
  for (const problem of problems) console.error(`::error::${problem}`)
  if (problems.length) process.exit(1)
}
