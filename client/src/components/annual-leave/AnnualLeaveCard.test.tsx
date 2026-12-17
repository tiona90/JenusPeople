import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import type { AnnualLeave, UserInfo } from '../../lib/types'
import AnnualLeaveCard from './AnnualLeaveCard'

/**
 * Nothing renders this card today, but its menu must not offer what the API
 * refuses: a request HR returned is the employee's alone to resubmit or withdraw
 * (`EditAnnualLeave` and `DeleteAnnualLeave` refuse anyone else).
 */
vi.mock('../../lib/hooks', () => ({
    useLeaveTypes: () => ({ data: [] }),
    useDeleteAnnualLeave: () => ({ isPending: false, mutate: vi.fn() }),
    useUpdateLeaveStatus: () => ({ isPending: false, mutate: vi.fn() }),
}))
vi.mock('./AnnualLeaveForm', () => ({ default: () => null }))

const returned: AnnualLeave = {
    id: 'L-ret',
    employeeId: 'u-emp',
    employeeName: 'Maria Employee',
    leaveTypeId: 1,
    startDate: '2027-03-01T00:00:00',
    endDate: '2027-03-04T00:00:00',
    totalDays: 4,
    reason: 'Trip',
    status: 'Returned',
} as AnnualLeave

const viewer = (id: string, roles: string[]) => ({ id, roles, displayName: id, email: `${id}@t.local` }) as unknown as UserInfo

function openMenu() {
    fireEvent.click(screen.getByTestId('MoreVertIcon').closest('button')!)
}

describe('AnnualLeaveCard on a returned request', () => {
    it('offers the owner Edit and Delete', () => {
        render(<AnnualLeaveCard leave={returned} user={viewer('u-emp', ['Employee'])} />)
        openMenu()
        expect(screen.getByText('Edit request')).toBeInTheDocument()
        expect(screen.getByText('Delete request')).toBeInTheDocument()
    })

    it.each([
        ['a Manager', ['Manager']],
        ['an HR Administrator', ['HR Administrator']],
        ['a System Administrator', ['System Administrator']],
    ])('offers %s neither', (_, roles) => {
        render(<AnnualLeaveCard leave={returned} user={viewer('u-other', roles)} />)
        expect(screen.queryByTestId('MoreVertIcon')).not.toBeInTheDocument()
        expect(screen.queryByText('Edit request')).not.toBeInTheDocument()
        expect(screen.queryByText('Delete request')).not.toBeInTheDocument()
    })
})
