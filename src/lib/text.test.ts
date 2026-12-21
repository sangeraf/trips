import { describe, expect, it } from 'vitest'
import { clip } from './text'

describe('clip', () => {
  it('keeps short text on one line', () => expect(clip(' a\n b ')).toBe('a b'))
  it('cuts long text with an ellipsis', () => expect(clip('abcd efgh', 5)).toBe('abcd…'))
})
