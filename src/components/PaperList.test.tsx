import { render } from 'preact'
import { afterEach, expect, it, vi } from 'vitest'
import type { Locale } from '../copy'
import { saveLastOpened } from '../lib/lastOpened'
import type { Paper } from '../types'
import { PaperList } from './PaperList'

const host = document.createElement('div')
const papers: Paper[] = [
  { id: 'review', title: 'Reviewed paper', name: 'review.pdf', size: 1, addedAt: '', state: 'done', score: { total: 0, decision: 'reject', version: 1 } },
  { id: 'pending', title: 'Pending paper', name: 'pending.pdf', size: 1, addedAt: '', state: 'reviewing' },
  { id: 'study', title: 'Understanding-only paper', name: 'study.pdf', size: 1, addedAt: '', state: 'scanned', scanOnly: true },
]

afterEach(() => {
  render(null, host)
  localStorage.clear()
  vi.useRealTimers()
})

it.each([
  ['en', 'Reviewed', 'Not reviewed', 'Score 0 out of 100', 'Last opened yesterday', 'Last opened 2 hours ago'],
  ['ja', 'レビュー済み', '未レビュー', 'スコア 0 点（100 点満点）', '最後に開いた時刻：昨日', '最後に開いた時刻：2 時間前'],
  ['zh-CN', '已评审', '未评审', '评分 0 分（满分 100 分）', '上次打开：昨天', '上次打开：2小时前'],
] as const)('shows localized library metadata in %s', (language, reviewed, notReviewed, score, yesterday, hoursAgo) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T09:00:00Z'))
  saveLastOpened('review', 'review')
  vi.setSystemTime(new Date('2026-01-02T07:00:00Z'))
  saveLastOpened('study', 'study')
  vi.setSystemTime(new Date('2026-01-02T09:00:00Z'))

  const onSelect = vi.fn()
  const locale: Locale = language === 'zh-CN' ? 'zh' : language
  render(<PaperList papers={papers} locale={locale} onSelect={onSelect} />, host)
  const [study, review, pending] = host.querySelectorAll('li')
  expect([...host.querySelectorAll('.p-title')].map(title => title.textContent))
    .toEqual(['Understanding-only paper', 'Reviewed paper', 'Pending paper'])
  expect(review.querySelector('.score-badge')?.textContent).toBe('0')
  expect(review.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(score)
  expect(review.querySelector('.p-main > span.muted')?.textContent).toContain(reviewed)
  expect(review.querySelector('time')?.textContent).toBe(yesterday)
  expect(study.querySelector('time')?.textContent).toBe(hoursAgo)
  expect(pending.querySelector('time')).toBeNull()
  for (const row of [study, pending]) {
    expect(row.querySelector('.p-main > span.muted')?.textContent).toContain(notReviewed)
    expect(row.querySelector('[role="img"]')).toBeNull()
  }
  study.querySelector('button')!.click()
  expect(onSelect).toHaveBeenCalledWith('study')
})
