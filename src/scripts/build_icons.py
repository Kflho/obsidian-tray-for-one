"""Build Tray for One tray icon PNG files from the source SVG.

Run from the project root:
    python src/scripts/build_icons.py

Requires cairosvg. PNG outputs are ignored by git; only the SVG source and
`src/generated/icon_data.ts` are tracked.
"""

from __future__ import annotations

from pathlib import Path

import cairosvg

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets" / "tray-for-one.svg"
SIZES = (16, 24, 32, 48, 64, 128, 256)


def main() -> None:
    svg = SOURCE.read_text(encoding="utf-8")
    for size in SIZES:
        output = ROOT / "assets" / f"tray-for-one-{size}.png"
        cairosvg.svg2png(
            bytestring=svg.encode("utf-8"),
            write_to=str(output),
            output_width=size,
            output_height=size,
        )
        print(f"wrote {output.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
