/** fishes `specs.py` → BEAD_SPECS */
const SPECS = {
  midi_5mm: {
    id: 'midi_5mm',
    label: '5mm 标准豆（Midi）',
    bead_mm: 5.0,
    board_cells: 29,
    note: '最常见规格，单块方形底板 29×29 格'
  },
  mini_2_6mm: {
    id: 'mini_2_6mm',
    label: '2.6mm 迷你豆（Mini）',
    bead_mm: 2.6,
    board_cells: 57,
    note: '细节更细腻，单块方形底板 57×57 格'
  }
}

function getBeadSpec(id) {
  return SPECS[id] || SPECS.midi_5mm
}

module.exports = {
  getBeadSpec,
  SPECS
}
