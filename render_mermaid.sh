#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <input.md> [output.md] [svg|png] [puppeteer-config.json]" >&2
  exit 1
fi

INPUT_MD="$1"
OUTPUT_MD="${2:-${INPUT_MD%.md}.rendered.md}"
EXT="${3:-svg}"
PUPPETEER_CFG="${4:-${PUPPETEER_CONFIG:-}}"
OUT_DIR="$(dirname "$OUTPUT_MD")"
ASSET_DIR="$OUT_DIR/mermaid-assets"

if ! command -v mmdc >/dev/null 2>&1; then
  echo "Error: 'mmdc' not found. Install with: npm install -g @mermaid-js/mermaid-cli" >&2
  exit 1
fi

mkdir -p "$ASSET_DIR"

awk -v asset_dir="$ASSET_DIR" -v ext="$EXT" -v pptr_cfg="$PUPPETEER_CFG" -v base_name="$(basename "${INPUT_MD%.md}")" '
BEGIN {
  in_mermaid = 0
  block_idx = 0
  mmd_file = ""
}
/^```[[:space:]]*mermaid[[:space:]]*$/ {
  in_mermaid = 1
  block_idx++
  mmd_file = sprintf("%s/%s-%02d.mmd", asset_dir, base_name, block_idx)
  printf "" > mmd_file
  next
}
in_mermaid && /^```[[:space:]]*$/ {
  in_mermaid = 0
  out_img = sprintf("%s/%s-%02d.%s", asset_dir, base_name, block_idx, ext)
  if (pptr_cfg != "") {
    cmd = sprintf("mmdc -i '\''%s'\'' -o '\''%s'\'' -p '\''%s'\'' -b transparent >/dev/null 2>&1", mmd_file, out_img, pptr_cfg)
  } else {
    cmd = sprintf("mmdc -i '\''%s'\'' -o '\''%s'\'' -b transparent >/dev/null 2>&1", mmd_file, out_img)
  }
  if (system(cmd) != 0) {
    printf("Warning: failed to render %s; keeping raw mermaid block.\n", mmd_file) > "/dev/stderr"
    printf("```mermaid\n")
    while ((getline line < mmd_file) > 0) {
      print line
    }
    close(mmd_file)
    print "```"
  } else {
    printf("![Mermaid diagram %d](%s)\n", block_idx, out_img)
  }
  next
}
in_mermaid {
  print $0 >> mmd_file
  next
}
{
  print $0
}
' "$INPUT_MD" > "$OUTPUT_MD"

echo "Wrote: $OUTPUT_MD"
echo "Diagrams saved in: $ASSET_DIR"
