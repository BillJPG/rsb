// Vercel runs api/*.ts as native ESM ("type": "module"), where a relative import without a file
// extension fails at runtime (ERR_MODULE_NOT_FOUND → FUNCTION_INVOCATION_FAILED). Vite, tsx and
// vitest resolve extensionless imports, so only this test catches it before deploy.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('api/ relative imports', () => {
  const dir = join(__dirname, '../../api')
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    it(`${f} uses .js extensions on relative imports`, () => {
      const src = readFileSync(join(dir, f), 'utf8')
      const bad = [...src.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]).filter((p) => !p.endsWith('.js'))
      expect(bad).toEqual([])
    })
  }
})
