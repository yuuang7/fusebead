"""拼豆规格与图纸底板常量。"""

from __future__ import annotations

from dataclasses import dataclass

MIN_GRID = 16
MAX_GRID = 104
DEFAULT_GRID = 78
ALLOWED_GRID = (29, 52, 78, 104)
MIN_COLORS = 2
MAX_COLORS = 96
ALLOWED_COLORS = (12, 16, 20, 24, 32, 40, 48, 64)
MIN_MARGIN_CELLS = 0
MAX_MARGIN_CELLS = 8
MIN_MERGE_DELTA_E = 0.0
MAX_MERGE_DELTA_E = 12.0
DEFAULT_MERGE_DELTA_E = 5.0


@dataclass(frozen=True)
class BeadSpec:
    spec_id: str
    label: str
    bead_mm: float
    board_cells: int
    note: str

    def physical_size_mm(self, cells_w: int, cells_h: int) -> tuple[float, float]:
        return round(cells_w * self.bead_mm, 1), round(cells_h * self.bead_mm, 1)


BEAD_SPECS: dict[str, BeadSpec] = {
    "midi_5mm": BeadSpec(
        spec_id="midi_5mm",
        label="5mm 标准豆（Midi）",
        bead_mm=5.0,
        board_cells=29,
        note="最常见规格，单块方形底板 29×29 格",
    ),
    "mini_2_6mm": BeadSpec(
        spec_id="mini_2_6mm",
        label="2.6mm 迷你豆（Mini）",
        bead_mm=2.6,
        board_cells=57,
        note="细节更细腻，单块方形底板 57×57 格",
    ),
}
DEFAULT_BEAD_SPEC = "midi_5mm"

BACKGROUND_STYLES = {
    "transparent": "透明底（PNG 可叠加）",
    "white": "纯白底",
    "light_grid": "浅灰网格底",
}
DEFAULT_BACKGROUND_STYLE = "light_grid"

PAPER_RGB = (255, 255, 255)
EMPTY_CELL_RGB = (244, 244, 245)
GRID_LINE_RGB = (214, 214, 218)
BOLD_LINE_RGB = (110, 110, 118)
BOARD_LINE_RGB = (220, 38, 38)
AXIS_TEXT_RGB = (63, 63, 70)
TITLE_TEXT_RGB = (24, 24, 27)


def get_bead_spec(spec_id: str | None) -> BeadSpec:
    return BEAD_SPECS.get((spec_id or DEFAULT_BEAD_SPEC).strip().lower(), BEAD_SPECS[DEFAULT_BEAD_SPEC])


def bead_spec_options() -> list[dict[str, str]]:
    return [{"id": s.spec_id, "label": s.label, "description": s.note} for s in BEAD_SPECS.values()]


def background_options() -> list[dict[str, str]]:
    return [{"id": k, "label": v} for k, v in BACKGROUND_STYLES.items()]
