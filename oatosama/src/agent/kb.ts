// Single import point for the knowledge base (src/kb, shared contract). Everything in src/agent imports from here.
export { buildCoreDocs, notesToDocs, createIndex, search, kbStats, tokenize, AI_NOTE_MARK, isAiWrittenNote, type KbDoc, type KbHit, type KbIndex } from '../kb'
