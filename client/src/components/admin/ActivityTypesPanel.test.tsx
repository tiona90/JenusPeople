import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, expect, it, vi } from 'vitest'
import { StoreProvider } from '../../lib/mobx'
import type { ProjectActivityType } from '../../lib/types'
import ActivityTypesPanel from './ActivityTypesPanel'

// Each activity card carries an audit trail: when and by whom it was created and last
// updated. Rows predating the stamps have no creation date at all.
vi.mock('../../lib/api', () => ({
    getProjectActivityTypes: vi.fn(),
    createProjectActivityType: vi.fn(),
    updateProjectActivityType: vi.fn(),
    deleteProjectActivityType: vi.fn(),
}))

const api = vi.mocked(await import('../../lib/api'))

function activity(id: number, name: string, extra: Partial<ProjectActivityType> = {}): ProjectActivityType {
    return { id, name, description: '', icon: '🛠', colorKey: 'default', isActive: true, hoursYtd: 0, usedInProjects: 0, ...extra }
}

async function renderPanel() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <StoreProvider>
            <QueryClientProvider client={queryClient}>
                <ActivityTypesPanel />
            </QueryClientProvider>
        </StoreProvider>,
    )
    await screen.findByText('Development')
}

function trailOf(name: string) {
    return within(screen.getByText(name).closest<HTMLElement>('div[class]')!.parentElement!.parentElement!.parentElement!.parentElement!)
        .getByTestId('audit-trail')
}

beforeEach(() => {
    vi.clearAllMocks()
})

it('shows who created and last updated an activity, and when', async () => {
    api.getProjectActivityTypes.mockResolvedValue([
        activity(1, 'Development', {
            createdAt: '2026-03-01T08:30:00', createdByName: 'Admin User',
            updatedAt: '2026-03-05T10:00:00', updatedByName: 'Sam Admin',
        }),
    ])
    await renderPanel()

    expect(trailOf('Development')).toHaveTextContent('Created1 Mar 2026, 08:30 · Admin User')
    expect(trailOf('Development')).toHaveTextContent('Updated5 Mar 2026, 10:00 · Sam Admin')
})

it('reads "Not recorded" for an unknown creation date and "Never" for an activity not yet edited', async () => {
    api.getProjectActivityTypes.mockResolvedValue([activity(1, 'Development')])
    await renderPanel()

    expect(trailOf('Development')).toHaveTextContent('CreatedNot recorded')
    expect(trailOf('Development')).toHaveTextContent('UpdatedNever')
})
