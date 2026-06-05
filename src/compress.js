import { parseArgs } from 'node:util'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const HELP = `compressx — compress PNG/JPG textures to KTX2 (Basis Universal)

Usage:
  compressx [input] [options]

Arguments:
  input                 Directory (or single file) to compress. Default: current dir.

Options:
  -o, --out <dir>       Output directory. Default: <input>/ktx2
  -s, --size <px>       Resize so the largest side <= px (keeps ratio). Default: original
  -f, --force           Overwrite existing .ktx2 files (default: skip them)
      --flat            Do not recurse into subdirectories
      --uastc           Force UASTC encoding for every texture (higher quality, larger)
      --qlevel <n>      ETC1S quality level 1-255 (default: 128)
      --clevel <n>      ETC1S compression level 0-5 (default: 2)
  -h, --help            Show this help
  -v, --version         Show version

Encoding is chosen automatically from the filename suffix (before the extension):
  *-color / *-basecolor / *-albedo / *-emissive  → sRGB color (ETC1S)
  *-normal / *-norm                               → UASTC (high quality)
  everything else                                  → linear data (ETC1S)

Requires the 'toktx' binary from KTX-Software:
  https://github.com/KhronosGroup/KTX-Software/releases

Examples:
  compressx                       # compress ./ into ./ktx2
  compressx public/textures -s 2048
  compressx ./tex -o ./out --force --uastc
`

const SRGB_SUFFIXES = new Set(['color', 'basecolor', 'albedo', 'emissive'])

// Flags toktx déduits du suffixe du nom de fichier (ex: brick-color.png).
function ktx2Flags(file, opts) {
  const stem = basename(file, extname(file)).toLowerCase()
  const suffix = stem.split('-').at(-1)
  const isNormal = suffix === 'normal' || suffix === 'norm'
  const isSrgb = SRGB_SUFFIXES.has(suffix)

  const flags = ['--t2', '--genmipmap']
  if (isSrgb) flags.push('--assign_oetf', 'srgb')

  if (opts.uastc || isNormal) {
    flags.push('--encode', 'uastc', '--zcmp', '18')
  } else {
    flags.push('--encode', 'etc1s', '--clevel', String(opts.clevel), '--qlevel', String(opts.qlevel))
  }
  return flags
}

function listTextures(dir, recursive) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      // Never descend into our own output folders.
      if (entry.name === 'ktx2' || entry.name === 'compressed') continue
      if (recursive) out.push(...listTextures(full, recursive))
      continue
    }
    if (/\.(png|jpe?g)$/i.test(entry.name)) out.push(full)
  }
  return out
}

function fmtBytes(n) {
  if (n > 1e6) return (n / 1e6).toFixed(1) + ' MB'
  if (n > 1e3) return (n / 1e3).toFixed(0) + ' KB'
  return n + ' B'
}

export async function run(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      size: { type: 'string', short: 's' },
      force: { type: 'boolean', short: 'f', default: false },
      flat: { type: 'boolean', default: false },
      uastc: { type: 'boolean', default: false },
      qlevel: { type: 'string', default: '128' },
      clevel: { type: 'string', default: '2' },
      help: { type: 'boolean', short: 'h', default: false },
      version: { type: 'boolean', short: 'v', default: false },
    },
  })

  if (values.help) {
    process.stdout.write(HELP)
    return
  }
  if (values.version) {
    const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url))
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    process.stdout.write(`${pkg.version}\n`)
    return
  }

  const input = resolve(positionals[0] ?? '.')
  if (!existsSync(input)) throw new Error(`Input not found: ${input}`)

  const isFile = statSync(input).isFile()
  const inputDir = isFile ? dirname(input) : input
  const outDir = resolve(values.out ?? join(inputDir, 'ktx2'))
  const recursive = !values.flat
  const size = values.size ?? 'original'
  const opts = {
    uastc: values.uastc,
    qlevel: values.qlevel,
    clevel: values.clevel,
  }

  // Vérifier toktx.
  try {
    execFileSync('toktx', ['--version'], { stdio: 'pipe' })
  } catch {
    throw new Error(
      "'toktx' not found. Install KTX-Software and make sure toktx is on your PATH:\n" +
        '  https://github.com/KhronosGroup/KTX-Software/releases'
    )
  }

  // Charger sharp (dépendance du paquet).
  let sharp
  try {
    sharp = (await import('sharp')).default
  } catch {
    throw new Error("'sharp' is missing. Reinstall the tool (npm i -g compressx).")
  }

  const files = isFile ? [input] : listTextures(input, recursive)
  if (files.length === 0) {
    console.log(`No PNG/JPG found in ${input}`)
    return
  }

  mkdirSync(outDir, { recursive: true })

  let done = 0
  let skipped = 0
  let failed = 0
  let totalBefore = 0
  let totalAfter = 0

  for (const src of files) {
    // Préserver l'arborescence relative pour éviter les collisions de noms.
    const rel = isFile ? basename(src) : relative(inputDir, src)
    const outName = join(dirname(rel), basename(rel, extname(rel)) + '.ktx2')
    const outPath = join(outDir, outName)

    if (!values.force && existsSync(outPath)) {
      skipped++
      continue
    }

    const tmp = mkdtempSync(resolve(tmpdir(), 'compressx-'))
    const tmpPng = join(tmp, 'in.png')
    try {
      let img = sharp(src)
      if (size !== 'original') {
        const px = Number(size)
        if (!Number.isFinite(px) || px <= 0) throw new Error(`Invalid --size: ${size}`)
        img = img.resize(px, px, { fit: 'inside', withoutEnlargement: true })
      }
      await img.png().toFile(tmpPng)

      mkdirSync(dirname(outPath), { recursive: true })
      const flags = ktx2Flags(src, opts)
      const result = spawnSync('toktx', [...flags, outPath, tmpPng], { stdio: 'pipe' })
      if (result.status !== 0) {
        throw new Error(result.stderr?.toString().trim() || `toktx exited ${result.status}`)
      }

      const before = statSync(src).size
      const after = statSync(outPath).size
      totalBefore += before
      totalAfter += after
      done++
      const pct = ((1 - after / before) * 100).toFixed(0)
      console.log(`✓ ${rel} → ${outName}  (${fmtBytes(before)} → ${fmtBytes(after)}, -${pct}%)`)
    } catch (err) {
      failed++
      console.error(`✗ ${rel}: ${err.message}`)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  }

  const parts = [`${done} compressed`]
  if (skipped) parts.push(`${skipped} skipped (use --force)`)
  if (failed) parts.push(`${failed} failed`)
  console.log(`\n${parts.join(', ')} → ${outDir}`)
  if (done) {
    const pct = ((1 - totalAfter / totalBefore) * 100).toFixed(1)
    console.log(`Total: ${fmtBytes(totalBefore)} → ${fmtBytes(totalAfter)} (-${pct}%)`)
  }
  if (failed) process.exitCode = 1
}
