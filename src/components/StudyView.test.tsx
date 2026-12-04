import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'
import { AI_ERROR_COPY, COPY } from '../copy'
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
