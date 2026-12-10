// The knowledge-base index the tutor searches: core docs (decks, glossaries, enemies, guides) built once,
// plus the learner's own Knowledge Map notes (rebuilt when notes change).
import type { KnowledgeNode } from '../types'
import { buildCoreDocs, createIndex, notesToDocs, type KbDoc, type KbIndex } from './kb'

let core: KbDoc[] | null = null
export const coreDocs = () => (core ??= buildCoreDocs())

export function tutorIndex(nodes: Record<string, KnowledgeNode>): KbIndex {
  return createIndex([...coreDocs(), ...notesToDocs(Object.values(nodes))])
}
