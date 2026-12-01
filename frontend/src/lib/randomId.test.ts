import { describe, expect, it } from 'vitest'
import { randomId } from './randomId'

describe('randomId', () => {
  it('returns hex ids the backend accepts as client_review_id', () => {
    const id = randomId()
    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(randomId()).not.toBe(id)
  })
})
