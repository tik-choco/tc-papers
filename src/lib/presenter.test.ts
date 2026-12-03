import { expect, it } from 'vitest'
import { paperSourceUrl } from './presenter'

it('finds a paper identifier in the filename or first-page heading', () => {
  expect(paperSourceUrl('2401.01234v2.pdf', '')).toBe('https://arxiv.org/abs/2401.01234v2')
  expect(paperSourceUrl('paper.pdf', 'Title\nDOI: 10.1234/paper\nAbstract')).toBe('https://doi.org/10.1234/paper')
  expect(paperSourceUrl('paper.pdf', 'Title\nAbstract\nCites doi:10.1234/other')).toBeUndefined()
})
