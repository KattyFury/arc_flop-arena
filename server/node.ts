/**
 * Node built-ins for server modules.
 *
 * The frontend build aliases `node:crypto`, `node:fs` and friends to browser
 * polyfills. Server modules loaded through Vite SSR must use the real ones, so
 * they are fetched with process.getBuiltinModule, which bypasses that aliasing.
 */
type Crypto = typeof import('node:crypto')
type Fs = typeof import('node:fs')
type Path = typeof import('node:path')

const crypto = process.getBuiltinModule('node:crypto') as Crypto
const fs = process.getBuiltinModule('node:fs') as Fs
const path = process.getBuiltinModule('node:path') as Path

export const { createHash, createCipheriv, createDecipheriv, randomBytes } = crypto
export const { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, chmodSync, rmSync } = fs
export const { join, dirname } = path
