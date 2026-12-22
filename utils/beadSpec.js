/** 拼豆规格短文案（结果页 / 记录卡等共用） */
function beadSpecShort(specOrJob) {
  let id = ''
  if (typeof specOrJob === 'string') id = specOrJob
  else if (specOrJob && specOrJob.fuse_bead_params) id = specOrJob.fuse_bead_params.bead_spec || ''
  if (id === 'mini_2_6mm') return '2.6 mm'
  if (id === 'midi_5mm') return '5 mm'
  return '5 mm'
}

module.exports = { beadSpecShort }