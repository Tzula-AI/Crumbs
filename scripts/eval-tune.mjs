#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { data, inLibrary, loadCorpus, loadTools, root } from './eval-tools.mjs'

const tools = await loadTools()
const { corpus, outputs } = await loadCorpus(tools)
const before = JSON.parse(await readFile(join(data, 'baseline.json'), 'utf8'))
const tuned = await inLibrary((dir) => tools.tune(dir, corpus, outputs, before.dev))
await writeFile(join(root, 'src/main/engine/retrieval/tuning.json'), `${JSON.stringify(tuned, null, 1)}\n`)
console.log(tuned)
