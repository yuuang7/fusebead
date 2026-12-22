const { processFuseBeadImage, renderGridSheet, renderGridThumbnail, getLocalMetaDefaults } = require('./processor')
const { suggestMergeFromBuffer } = require('./mergeSuggest')
const { optimizeGrid } = require('./optimize')
const { remoteStyleOverrides, renderStyleOptions, renderStyleLabel } = require('./renderStyles')
const { loadCatalog } = require('./paletteCatalog')

module.exports = {
  processFuseBeadImage,
  suggestMergeFromBuffer,
  renderGridSheet,
  renderGridThumbnail,
  optimizeGrid,
  getLocalMetaDefaults,
  remoteStyleOverrides,
  renderStyleOptions,
  renderStyleLabel,
  loadCatalog
}
