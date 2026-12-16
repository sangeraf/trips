import { describe, expect, it } from 'vitest'
import { newerThan } from './update'

describe('newerThan', () => {
  it('reports a build with a higher run number', () => {
    expect(newerThan({ version: '0.21', run: 120 }, 119)).toBe('0.21')
  })
  it('ignores the same or older builds, local builds and bad data', () => {
    expect(newerThan({ version: '0.20', run: 119 }, 119)).toBeNull()
    expect(newerThan({ version: '0.21', run: 120 }, 0)).toBeNull()
    expect(newerThan({ run: '120' }, 1)).toBeNull()
    expect(newerThan(null, 1)).toBeNull()
  })
})
