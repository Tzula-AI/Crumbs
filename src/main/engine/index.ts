import type { CreateEngine } from './contract'
import { openEngine } from './engine'

export const createEngine: CreateEngine = (options) => openEngine(options)
