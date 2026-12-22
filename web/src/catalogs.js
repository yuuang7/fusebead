import mard221 from '../../functions/memes/fuseBeadLocal/data/mard_221.json'
import mard291 from '../../functions/memes/fuseBeadLocal/data/mard-291-github.json'
import artkalM from '../../functions/memes/fuseBeadLocal/data/artkal-m-221-official.json'
import artkalC from '../../functions/memes/fuseBeadLocal/data/artkal-c-197-official.json'
import coco291 from '../../functions/memes/fuseBeadLocal/data/coco-291.json'
import paletteCatalog from '../../functions/memes/fuseBeadLocal/paletteCatalog.js'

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