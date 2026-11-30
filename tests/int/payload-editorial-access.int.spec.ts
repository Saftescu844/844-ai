// @vitest-environment node
import type { AccessArgs } from 'payload'
import { describe, expect, it } from 'vitest'
import payloadConfig from '@/payload.config'
import type { Useri } from '@/payload-types'

function accessArgs(role?: Useri['rol']): AccessArgs {
  const user = role ? { id: 1, collection: 'useri', rol: role } : null
  return { req: { user } as AccessArgs['req'] }
}

describe('Payload editorial access', () => {
  it.each([
    { role: undefined, versions: false, jobs: false },
    { role: 'cititor', versions: false, jobs: false },
    { role: 'contributor', versions: false, jobs: false },
    { role: 'editor', versions: true, jobs: false },
    { role: 'admin', versions: true, jobs: true },
  ] as const)('enforces history and manual job permissions for $role', async ({ role, versions, jobs }) => {
    const config = await payloadConfig
    const args = accessArgs(role)

    for (const slug of ['articole', 'flash-ai']) {
      const collection = config.collections.find(item => item.slug === slug)
      expect(await collection?.access?.readVersions?.(args)).toBe(versions)
      expect(await collection?.access?.read?.(args)).toEqual(
        versions ? true : { _status: { equals: 'published' } },
      )
    }

    expect(await config.jobs.access?.run?.(args)).toBe(jobs)
  })
})
