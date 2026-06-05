# compressx

Compress PNG/JPG textures to **KTX2** (Basis Universal) from the command line.
Drop it in any folder, point it at your textures, get GPU-ready `.ktx2` files.

Wraps [`toktx`](https://github.com/KhronosGroup/KTX-Software) and
[`sharp`](https://sharp.pixelplumbing.com/): sharp resizes, toktx encodes.

## Requirements

- Node ≥ 18.17
- `toktx` on your PATH — install **KTX-Software**:
  https://github.com/KhronosGroup/KTX-Software/releases
  (`toktx --version` should work)

## Install

```bash
# global (then use the `compressx` command anywhere)
npm install -g ktx2-compress

# or run without installing
npx ktx2-compress public/textures -s 2048

# or local dev link
git clone … && cd ktx2-compress && npm install && npm link
```

> Package name is `ktx2-compress`; the installed command is `compressx`.

## Usage

```bash
compressx [input] [options]
```

`input` is a directory (recursed by default) or a single file. Default: current
directory. Output goes to `<input>/ktx2` unless `--out` is given. The relative
folder structure is preserved in the output.

### Options

| Option | Description |
| --- | --- |
| `-o, --out <dir>` | Output directory (default `<input>/ktx2`) |
| `-s, --size <px>` | Resize so the longest side ≤ px (keeps ratio) |
| `-f, --force` | Overwrite existing `.ktx2` (default: skip) |
| `--flat` | Don't recurse into subdirectories |
| `--uastc` | Force UASTC for every texture (higher quality, larger) |
| `--qlevel <n>` | ETC1S quality 1–255 (default 128) |
| `--clevel <n>` | ETC1S compression 0–5 (default 2) |
| `-h, --help` | Help |
| `-v, --version` | Version |

### Automatic encoding by filename suffix

The suffix before the extension picks the encoding:

| Suffix | Encoding |
| --- | --- |
| `-color`, `-basecolor`, `-albedo`, `-emissive` | sRGB color (ETC1S) |
| `-normal`, `-norm` | UASTC (high quality) |
| anything else | linear data (ETC1S) |

So `brick-color.png` → sRGB, `brick-normal.png` → UASTC, `brick-rough.png` → linear.

### Examples

```bash
compressx                          # ./  →  ./ktx2
compressx public/textures -s 2048  # resize + compress a whole tree
compressx ./tex -o ./dist --force  # custom output, overwrite
compressx hero-normal.png          # a single file
```

## Loading KTX2 in three.js

```js
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js'
const ktx2 = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(renderer)
```

## License

MIT
