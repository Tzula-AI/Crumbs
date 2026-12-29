#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { data, inLibrary, loadCorpus, loadSounds, loadTools, root } from './eval-tools.mjs'

const tools = await loadTools()
const { corpus, outputs } = await loadCorpus(tools)
const before = JSON.parse(await readFile(join(data, 'baseline.json'), 'utf8'))
const tunedWithout = await inLibrary((dir) => tools.tune(dir, corpus, outputs, before.dev))
const sounds = await loadSounds(tools, { corpus, outputs })
const tuned = await inLibrary((dir) => tools.tuneSounds(dir, sounds.corpus, sounds.outputs, tunedWithout))
await writeFile(join(root, 'src/main/engine/retrieval/tuning.json'), `${JSON.stringify(tuned, null, 1)}\n`)
console.log(tuned)
