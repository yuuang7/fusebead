import mard221 from '../engine/data/mard_221.json'
import mard291 from '../engine/data/mard-291-github.json'
import artkalM from '../engine/data/artkal-m-221-official.json'
import artkalC from '../engine/data/artkal-c-197-official.json'
import coco291 from '../engine/data/coco-291.json'
import paletteCatalog from '../engine/paletteCatalog.js'

const MAP = {
  'mard_221.json': mard221,
  'mard-291-github.json': mard291,
  'artkal-m-221-official.json': artkalM,
  'artkal-c-197-official.json': artkalC,
  'coco-291.json': coco291
}

export function installCatalogResolver() {
  paletteCatalog.setCatalogJsonResolver((filename) => MAP[filename] || null)
}