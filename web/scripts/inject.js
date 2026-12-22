import { Buffer } from 'buffer'
import process from 'process/browser.js'
import * as util from 'util'
import EventEmitter from 'events'

globalThis.Buffer = Buffer
globalThis.process = process
globalThis.util = util
globalThis.EventEmitter = EventEmitter