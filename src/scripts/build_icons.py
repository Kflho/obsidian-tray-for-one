"""Build Tray for One tray icon PNG files and the preview image from the source SVG.

Run from the project root:
    python src/scripts/build_icons.py

Requires cairosvg. PNG outputs and the preview are ignored by git; only the SVG
source and `src/generated/icon_data.ts` are tracked.
"""

from __future__ import annotations

import base64
from pathlib import Path

import cairosvg

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets" / "tray-for-one.svg"
SIZES = (16, 24, 32, 48, 64, 128, 256)
PREVIEW = ROOT.parent / "dev" / "technical_solution_docs" / "tray_for_one_icon_preview.png"
PREVIEW_TOP_SIZES = (16, 24, 32, 48, 64)
PREVIEW_BOTTOM_SIZE = 128


def build_pngs(svg: str) -> None:
    for size in SIZES:
        output = ROOT / "assets" / f"tray-for-one-{size}.png"
        cairosvg.svg2png(
            bytestring=svg.encode("utf-8"),
            write_to=str(output),
            output_width=size,
            output_height=size,
        )
        print(f"wrote {output.relative_to(ROOT)}")


def build_preview() -> None:
    images: list[str] = []
    top_centers = (50, 106, 168, 236, 315)
    for panel_x, panel_fill in ((0, "#F3F4F6"), (400, "#202124")):
        images.append(f'  <rect x="{panel_x}" y="0" width="400" height="360" fill="{panel_fill}"/>')
        for size, center_x in zip(PREVIEW_TOP_SIZES, top_centers):
            data = base64.b64encode((ROOT / "assets" / f"tray-for-one-{size}.png").read_bytes()).decode("ascii")
            x = panel_x + center_x - size / 2
            y = 78 - size / 2
            images.append(
                f'  <image x="{x:g}" y="{y:g}" width="{size}" height="{size}" '
                f'href="data:image/png;base64,{data}"/>'
            )
        data = base64.b64encode(
            (ROOT / "assets" / f"tray-for-one-{PREVIEW_BOTTOM_SIZE}.png").read_bytes()
        ).decode("ascii")
        x = panel_x + 200 - PREVIEW_BOTTOM_SIZE / 2
        images.append(
            f'  <image x="{x:g}" y="176" width="{PREVIEW_BOTTOM_SIZE}" height="{PREVIEW_BOTTOM_SIZE}" '
            f'href="data:image/png;base64,{data}"/>'
        )
    preview_svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        'width="800" height="360" viewBox="0 0 800 360">\n'
        + "\n".join(images)
        + "\n</svg>\n"
    )
    PREVIEW.parent.mkdir(parents=True, exist_ok=True)
    cairosvg.svg2png(
        bytestring=preview_svg.encode("utf-8"),
        write_to=str(PREVIEW),
        output_width=800,
        output_height=360,
    )
    print(f"wrote {PREVIEW}")


def main() -> None:
    svg = SOURCE.read_text(encoding="utf-8")
    build_pngs(svg)
    build_preview()


if __name__ == "__main__":
    main()
