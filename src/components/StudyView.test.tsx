import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'
import { App } from '../app'
import { STORAGE_KEY } from '../lib/store'
import { AI_ERROR_COPY, COPY, detectLocale } from '../copy'
import { applyAnswer, parseStory } from '../lib/study'
import type { Paper } from '../types'
import { StudyView } from './StudyView'

vi.mock('./PdfPane', () => ({ PdfPane: () => null }))

it.each([
  ['en', 'Map the story first. Then use the Ask box to add answers to your understanding tree.',
    'Type your first question in the Ask box. The answer will be added to your understanding tree.'],
  ['ja', 'まずストーリーを可視化しましょう。「質問」欄から質問すると、答えが理解ツリーに追加されます。',
    '「質問」欄に最初の質問を入力しましょう。答えが理解ツリーに追加されます。'],
  ['zh', '请先绘制论文脉络，再在「提问」框中输入问题。答案会添加到理解树中。',
    '在「提问」框中输入你的第一个问题。答案会添加到理解树中。'],
] as const)('guides a reader to their first question in %s', (locale, beforeMapping, afterMapping) => {
  const paper: Paper = { id: 'paper', name: 'paper.pdf', size: 1, title: 'Paper', addedAt: '2026-01-01', state: 'scanned' }
  const container = document.createElement('div')
  const noop = () => {}
  const open = (paper: Paper) => act(() => render(
    <StudyView paper={paper} locale={locale} t={COPY[locale]} errorLabels={AI_ERROR_COPY[locale]}
      onSettings={noop} onSetup={noop} confirmAnalysis={() => true} onBack={noop} onMode={noop} />, container,
  ))
  const tree = () => container.querySelector('[data-panel="tree"] .panel-body')

  try {
    open(paper)
    expect(tree()?.textContent).toBe(beforeMapping)

    const study = parseStory('{"nodes":[{"label":"Method"}]}', 'fixture')
    open({ ...paper, study })
    expect(tree()?.textContent).toContain(afterMapping)
    expect(container.querySelector('textarea')?.getAttribute('aria-label')).toBe(COPY[locale].study.ask)

    const answered = applyAnswer(study, '{"nodeId":"n1","points":[{"text":"An answer"}]}',
      { text: 'Why?', askedAt: paper.addedAt, model: 'fixture' }, 'n1').study
    open({ ...paper, study: answered })
    expect(tree()?.textContent).toContain('An answer')
    expect(tree()?.textContent).not.toContain(afterMapping)
  } finally {
    act(() => render(null, container))
  }
})

it.each([
  ['en', 'Copy as Markdown', 'Copied', 'Method'],
  ['ja', 'Markdown をコピー', 'コピーしました', '手法'],
  ['zh-CN', '复制 Markdown', '已复制', '方法'],
])('copies the understanding tree and confirms in %s', async (language, label, copied, kind) => {
  const browserLanguage = vi.spyOn(navigator, 'language', 'get').mockReturnValue(language)
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  const locale = detectLocale()
  const container = document.createElement('div')
  const noop = () => {}
  const study = parseStory('{"thesis":"A thesis","nodes":[{"kind":"method","label":"Method","summary":"A summary"}]}', 'fixture')
  const { study: answered } = applyAnswer(study, '{"nodeId":"n1","points":[{"text":"An answer","page":2}]}',
    { text: 'Why?', askedAt: '2026-01-01', model: 'fixture' }, 'n1')
  const paper: Paper = { id: 'paper', name: 'paper.pdf', size: 1, title: 'Paper', addedAt: '2026-01-01', state: 'scanned', study: answered }

  try {
    act(() => render(
      <StudyView paper={paper} locale={locale} t={COPY[locale]} errorLabels={AI_ERROR_COPY[locale]}
        onSettings={noop} onSetup={noop} confirmAnalysis={() => true} onBack={noop} onMode={noop} />, container,
    ))
    const button = [...container.querySelectorAll('button')].find(button => button.textContent === label)
    expect(button).toBeDefined()
    await act(async () => { button!.click() })

    expect(writeText).toHaveBeenCalledExactlyOnceWith([
      '# Paper', '', '> A thesis', '', `## Method（${kind}）`, '', 'A summary', '',
      '- **Q1** Why?', '- An answer (p.2)', '',
    ].join('\n'))
    expect(button?.querySelector('[role="status"]')?.textContent).toBe(copied)
  } finally {
    act(() => render(null, container))
    browserLanguage.mockRestore()
    writeText.mockRestore()
  }
})

it('resumes each paper at its own section after reopening the app', () => {
  const study = parseStory('{"nodes":[{"label":"Introduction"},{"label":"Method"},{"label":"Results"}]}', 'fixture')
  const papers: Paper[] = ['First paper', 'Second paper'].map((title, index) => ({
    id: String(index + 1).repeat(64), name: title + '.pdf', title, size: 1, addedAt: '2026-01-01', state: 'scanned', study,
  }))
  const container = document.createElement('div')
  const blockedFetch = vi.fn(() => Promise.reject(new Error('External requests blocked')))
  vi.stubGlobal('fetch', blockedFetch)
  const url = location.href
  const mount = () => act(() => render(<App />, container))
  const unmount = () => act(() => render(null, container))
  const click = (label: string, selector = 'button') => {
    const button = [...container.querySelectorAll<HTMLElement>(selector)].find(el => el.textContent === label)
    expect(button, label).toBeDefined()
    act(() => button!.click())
  }
  const focus = () => container.querySelector('.focus h2')?.textContent

  try {
    history.replaceState(null, '', '/')
    localStorage.setItem('tc-papers:onboarding-done', '1')
    localStorage.setItem(STORAGE_KEY, JSON.stringify(papers))
    localStorage.setItem('tc-papers:last-opened', JSON.stringify({ id: papers[0]!.id, mode: 'study' }))
    mount()
    click('Continue reading First paper')
    expect(focus()).toBe('Introduction')
    click('Method', '.node-head')
    expect(focus()).toBe('Method')

    click('All papers')
    click('Second paper', '.p-title')
    click('Understand')
    click('Results', '.node-head')
    expect(focus()).toBe('Results')
    click('All papers')
    unmount()
    mount()

    click('Continue reading Second paper')
    expect(focus()).toBe('Results')
    click('All papers')
    click('First paper', '.p-title')
    click('Understand')
    expect(focus()).toBe('Method')

    unmount()
    const revisedStudy = { ...study, nodes: study.nodes.filter(node => node.label !== 'Method') }
    localStorage.setItem(STORAGE_KEY, JSON.stringify([{ ...papers[0], study: revisedStudy }, papers[1]]))
    mount()
    expect(focus()).toBe('Introduction')
    expect(blockedFetch).not.toHaveBeenCalled()
  } finally {
    unmount()
    localStorage.clear()
    history.replaceState(null, '', url)
    vi.unstubAllGlobals()
  }
})
