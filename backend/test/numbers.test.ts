import { describe, expect, it } from 'vitest'
import { extractNumbers, numbersMatch } from '../src/lib/numbers.js'

describe('extractNumbers', () => {
  it('reads decimals, thousands, percentages and negatives', () => {
    const nums = extractNumbers('BLEU 28.4 on 1,234 sentences (23.4%), effect −0.12, p = 0.003')
    expect(nums.map((n) => n.value)).toEqual([28.4, 1234, 23.4, -0.12, 0.003])
    expect(nums[2]!.percent).toBe(true)
    expect(nums[0]!.decimals).toBe(1)
  })

  it('skips figure/table/citation labels and flags years', () => {
    const nums = extractNumbers('As shown in Table 2 and Fig. 3 [12], in 2017 we had 6 layers')
    expect(nums.map((n) => n.value)).toEqual([2017, 6])
    expect(nums[0]!.likelyYear).toBe(true)
  })
})

describe('numbersMatch', () => {
  it('uses the reported precision as tolerance', () => {
    const [n] = extractNumbers('54.3')
    expect(numbersMatch(n!, 54.26)).toBe(true)
    expect(numbersMatch(n!, 54.36)).toBe(false)
  })

  it('accepts proportions for percentages', () => {
    const [n] = extractNumbers('23.4%')
    expect(numbersMatch(n!, 0.2341)).toBe(true)
  })
})
