// Shared types for the Oato-sensei agent (browser loop + tools + offline planner). Pure TS.
import type { CourseId } from '../types'
import type { KbHit } from './kb'

/** OpenAI-style tool call as returned by /api/chat (arguments is the raw JSON string from the model). */
export interface ToolCall {
  id: string
  name: string
  arguments: string
}

/** Wire format of a tool call inside an assistant message (OpenAI / OpenRouter schema). */
export interface WireToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/** A message the agent sends to /api/chat. Tool results use role 'tool'. */
export type AgentMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

/** JSON schema subset used for tool parameters (validated by src/agent/validate.ts). */
export interface JsonSchema {
  type: 'object' | 'string' | 'array' | 'integer' | 'number' | 'boolean'
  description?: string
  properties?: Record<string, JsonSchema>
  required?: string[]
  additionalProperties?: boolean
  enum?: string[]
  items?: JsonSchema
  minLength?: number
  maxLength?: number
  minItems?: number
  maxItems?: number
}

/** OpenAI-style function tool definition sent to the model. */
export interface ToolSchema {
  type: 'function'
  function: { name: string; description: string; parameters: JsonSchema }
}

/** Response of POST /api/chat when tools may be used. */
export interface AgentChatResponse {
  reply: string
  toolCalls?: ToolCall[]
  model: string
  offline: boolean
}

/** A retrieved source with its citation label ([S1], [S2], ...). */
export interface LabeledHit extends KbHit {
  label: string
}

export type TraceStep =
  | {
      type: 'retrieval'
      query: string
      auto: boolean
      hits: Array<Pick<LabeledHit, 'label' | 'title' | 'kind' | 'source' | 'score'>>
      /** Follow-up turn: 'question' = searched with the previous learner question; 'sources' = previous answer's sources carried over. */
      followUp?: 'question' | 'sources'
    }
  | { type: 'tool'; name: string; args: unknown; ok: boolean; resultSummary: string }
  | { type: 'answer'; model: string; offline: boolean; citations: string[]; removedCitations: string[]; promptVersion: string }

export interface LearnerProfile {
  course: CourseId
  level?: string
  /** Only present when the learner typed a name in settings (privacy: never the default). */
  name?: string
  weakCards: Array<{ id: string; name: string; meaning: string; accuracy: number; seen: number }>
  lastRuns: Array<{ won: boolean; floor: number; struggledWith: string[] }>
  focus: string[]
  focusDeck: string[]
}
