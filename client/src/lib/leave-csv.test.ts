import { describe, expect, it } from 'vitest'
import { leavesToCsv } from './leave-csv'
import type { AnnualLeave, LeaveStatusHistory, LeaveType } from './types'

const leave = (over: Partial<AnnualLeave>): AnnualLeave => ({
    id: 'l1', employeeId: 'u1', startDate: '2026-12-17T00:00:00', endDate: '2026-12-17T00:00:00',
    leaveTypeId: 1, reason: 'private reason', evidenceUrl: null, delegateId: 'u2', delegateName: 'Cover Person',
    status: 'Approved', createdAt: '2026-12-01T09:00:00Z', approvedAt: null, totalDays: 0.5,
    duration: 'HalfDayMorning', employeeName: 'Employee 1B', departmentName: 'Finance', childId: null, childName: '',
    ...over,
})
const types = new Map([[1, { id: 1, name: 'Annual Leave' } as LeaveType]])
const history = (over: Partial<LeaveStatusHistory>): LeaveStatusHistory => ({
    id: 'h', annualLeaveId: 'l1', employeeId: 'u1', employeeName: 'Employee 1B', changedByUserId: 'm',
    changedByUserName: 'Manager', leaveTypeName: null, oldStatus: 'Pending', newStatus: 'Approved',
    comment: null, changedAt: '2026-12-02T10:00:00Z', ...over,
})

describe('leavesToCsv', () => {
    it('writes a header and one row per leave, with the latest decision', () => {
        const csv = leavesToCsv([leave({})], types, [
            history({ id: 'a', changedByUserName: 'Earlier', changedAt: '2026-12-01T10:00:00Z' }),
            history({ id: 'b', changedByUserName: 'Theodoros Iona', comment: 'ok, enjoy' }),
        ])
        const [header, row] = csv.split('\r\n')
        expect(header).toBe('Employee,Department,Leave type,Start date,End date,Duration,Days,Status,Covered by,Child,Filed on,Last decision by,Last decision on,Decision comment')
        expect(row).toBe('Employee 1B,Finance,Annual Leave,2026-12-17,2026-12-17,Half day (AM),0.5,Approved,Cover Person,,2026-12-01,Theodoros Iona,2026-12-02,"ok, enjoy"')
    })

    it('never exports the employee\'s private reason', () => {
        expect(leavesToCsv([leave({})], types)).not.toContain('private reason')
    })

    it('names a missing department and the HR stage, and defuses formulas', () => {
        const [, row] = leavesToCsv([leave({ departmentName: '', status: 'AwaitingHrApproval', employeeName: '=CMD()' })], types).split('\r\n')
        expect(row).toContain('No department')
        expect(row).toContain('Awaiting HR approval')
        expect(row.startsWith("'=CMD()")).toBe(true)
    })
})
