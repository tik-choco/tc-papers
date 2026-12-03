import { afterEach, expect, it } from 'vitest'
import { clearMissingLastOpened, restoreLastOpened, saveLastOpened } from './lastOpened'

afterEach(() => localStorage.clear())

it('restores the last paper and mode using the current library title', () => {
  const paper = { id: 'paper', title: 'Current title' }
  expect(restoreLastOpened([paper])).toBeUndefined()
  saveLastOpened('paper', 'study')
  expect(restoreLastOpened([paper])).toEqual({ paper, mode: 'study' })
})

it('clears the saved entry when its paper is deleted', () => {
  const paper = { id: 'paper', title: 'Title' }
  saveLastOpened(paper.id, 'review')
  expect(restoreLastOpened([])).toBeUndefined()
  clearMissingLastOpened([])
  expect(restoreLastOpened([paper])).toBeUndefined()
})
