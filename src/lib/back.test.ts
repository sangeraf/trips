import { describe, expect, it } from 'vitest'
import { goBack, pushBack } from './back'

describe('back steps', () => {
  it('undoes the latest step first and skips forgotten ones', () => {
    const log: string[] = []
    pushBack(() => log.push('a'))
    const forget = pushBack(() => log.push('b'))
    pushBack(() => log.push('c'))
    forget()
    expect(goBack()).toBe(true)
    expect(goBack()).toBe(true)
    expect(goBack()).toBe(false)
    expect(log).toEqual(['c', 'a'])
  })
})
