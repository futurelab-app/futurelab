import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const eslint = new ESLint({ cwd: fileURLToPath(new URL('../..', import.meta.url)) })

const IMPORTS = '@typescript-eslint/no-restricted-imports'
const BALANCES = 'no-restricted-syntax'

/** The rules that fire for a short text linted under a file name, which need not exist. */
async function rules(filePath: string, code: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath })
  return result!.messages.map((message) => message.ruleId)
}

const importing = (from: string) => `import * as used from '${from}'\nexport { used }\n`

describe('module boundaries', { timeout: 30_000 }, () => {
  it.each([
    ['React in an engine', 'src/engines/projection/made-up.ts', 'react'],
    ['dexie in an engine', 'src/engines/projection/made-up.ts', 'dexie'],
    ['a feature in shared code', 'src/shared/made-up.ts', '@/features/firelab'],
    ['another feature in a feature', 'src/features/firelab/made-up.ts', '@/features/portfoliolab'],
    ['storage in a feature screen', 'src/features/firelab/made-up.tsx', '@/data/planRepository'],
    ['zod outside its one file', 'src/shared/made-up.ts', 'zod'],
    ['zod elsewhere in the plan format', 'src/domain/made-up.ts', 'zod'],
    ['a path that climbs out of a feature', 'src/features/firelab/made-up.ts', '../portfoliolab/thing'],
  ])('refuses %s', async (_, filePath, from) => {
    expect(await rules(filePath, importing(from))).toContain(IMPORTS)
  })

  it.each([
    ['storage in a feature service', 'src/features/firelab/services/made-up.ts', '@/data/planRepository'],
    ['zod in its one file', 'src/domain/zod.ts', 'zod'],
  ])('allows %s', async (_, filePath, from) => {
    expect(await rules(filePath, importing(from))).toEqual([])
  })

  it('allows a stored balance to be read only in the plan format', async () => {
    const code = 'export const balance = (account: { openingCents: number }) => account.openingCents\n'

    expect(await rules('src/engines/projection/made-up.ts', code)).toContain(BALANCES)
    expect(await rules('src/features/firelab/made-up.ts', code)).toContain(BALANCES)
    expect(await rules('src/domain/plan.ts', code)).toEqual([])
  })
})
