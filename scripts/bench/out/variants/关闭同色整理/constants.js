/** 与 fishes `app/instruments/fuse_bead/specs.py` 保持一致 */

const MIN_GRID = 16
const MAX_GRID = 104
const DEFAULT_GRID = 78
const ALLOWED_GRID = [29, 52, 78, 104]
const MIN_COLORS = 2
const MAX_COLORS = 96
const ALLOWED_COLORS = [12, 16, 20, 24, 32, 40, 48, 64]
const MIN_MERGE_DELTA_E = 0
const MAX_MERGE_DELTA_E = 12
const DEFAULT_MERGE_DELTA_E = 3.0
const PAPER_RGB = [255, 255, 255]
const EMPTY_CELL_RGB = [244, 244, 245]
const GRID_LINE_RGB = [214, 214, 218]
const BOLD_LINE_RGB = [110, 110, 118]
const AXIS_TEXT_RGB = [63, 63, 70]
/** 行列编号用：互相色差大、饱和度克制，白底可读且不刺眼 */
const AXIS_NUMBER_PALETTE = [
  [176, 52, 52],
  [36, 102, 168],
  [46, 128, 72],
  [148, 72, 168],
  [196, 108, 28],
  [20, 128, 128],
  [72, 64, 156],
  [168, 68, 96],
  [92, 112, 28],
  [28, 92, 132],
  [156, 84, 48],
  [88, 88, 112]
]
const BOARD_LINE_RGB = [220, 38, 38]

module.exports = {
  MIN_GRID,
  MAX_GRID,
  DEFAULT_GRID,
  ALLOWED_GRID,
  MIN_COLORS,
  MAX_COLORS,
  ALLOWED_COLORS,
  MIN_MERGE_DELTA_E,
  MAX_MERGE_DELTA_E,
  DEFAULT_MERGE_DELTA_E,
  PAPER_RGB,
  EMPTY_CELL_RGB,
  GRID_LINE_RGB,
  BOLD_LINE_RGB,
  AXIS_TEXT_RGB,
  AXIS_NUMBER_PALETTE,
  BOARD_LINE_RGB
}
