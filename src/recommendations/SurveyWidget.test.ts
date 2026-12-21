import { describe, it, expect, vi } from 'vitest'

const surveyGetPending = vi.fn()
vi.mock('../services/index', () => ({
  history: { surveyGetPending: () => surveyGetPending(), surveySkip: vi.fn(), surveyRespond: vi.fn() },
}))

import { createSurveyWidget } from './SurveyWidget'

describe('SurveyWidget', () => {
  it('hides itself instead of throwing when the question cannot be loaded', async () => {
    surveyGetPending.mockRejectedValue(new Error('backend down'))
    const container = document.createElement('div')
    const { check } = createSurveyWidget(container)
    await expect(check()).resolves.toBeUndefined()
    expect((container.firstElementChild as HTMLElement).style.display).toBe('none')
  })
})
