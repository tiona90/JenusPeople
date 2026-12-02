import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StoreProvider } from '../../lib/mobx'
import type { ChildLeaveEntitlementSummary, EmployeeProfile, Teammate, UserInfo } from '../../lib/types'
import ApplyLeavePage from './ApplyLeavePage'

/**
 * `/apply-leave` is the only leave-creation surface a user can actually reach —
 * `AnnualLeaveForm`, where the child picker was originally built, is rendered by
 * `AnnualLeaveList`, which nothing renders. So this page is where the per-child
 * wiring has to be proven: the server sets `ChildId` from the leave type and then
 * refuses a per-child request that names no child, which means a paternity request
 * from this page failed outright until it started sending one.
 *
 * These tests fail if `childId` is dropped from the payload, if the picker stops
 * appearing for a per-child type, or if a child leaks onto a type that has no
 * per-child entitlement.
 */
vi.mock('../../lib/api', () => ({
    createAnnualLeave: vi.fn(),
    getAnnualLeaves: vi.fn(),
    getAppSettings: vi.fn(),
    getChildLeaveEntitlements: vi.fn(),
    getEmployeeProfiles: vi.fn(),
    getHolidays: vi.fn(),
    getLeaveTypes: vi.fn(),
    getTeammates: vi.fn(),
    uploadCoverageHandover: vi.fn(),
    uploadLeaveEvidence: vi.fn(),
}))

const api = vi.mocked(await import('../../lib/api'))

const ANNUAL_LEAVE_TYPE = {
    id: 1, name: 'Annual Leave', requiresManagerApproval: true, isActive: true, affectsBalance: true,
    icon: '', colorKey: 'primary', description: '', paid: true, attachmentPolicy: 'None',
    defaultAllowance: 25, allowanceUnit: 'days/year', maxCarryoverDays: 0,
    perChildEntitlement: false, perChildTotalWeeks: 0, perChildWeeksPerYear: 0, childEligibleUntilAge: 0,
    accrualNotes: '', minNoticeDays: 0,
    maxConsecutiveDays: 0, halfDayAllowed: false, availableTo: 'Both',
} as const

/** As configured by migration: the budget is the per-child one, not `defaultAllowance`. */
const PATERNITY_LEAVE_TYPE = {
    ...ANNUAL_LEAVE_TYPE, id: 3, name: 'Paternity Leave', availableTo: 'Male', colorKey: 'paternity',
    defaultAllowance: 0, affectsBalance: false,
    perChildEntitlement: true, perChildTotalWeeks: 18, perChildWeeksPerYear: 5, childEligibleUntilAge: 15,
} as const

/**
 * As seeded: a flat 90-day allowance and no per-child ledger of its own, which is
 * why nothing else in the request path checks a child for it.
 */
const MATERNITY_LEAVE_TYPE = {
    ...ANNUAL_LEAVE_TYPE, id: 4, name: 'Maternity Leave', availableTo: 'Female', colorKey: 'maternity',
    defaultAllowance: 90, allowanceUnit: 'days/event', affectsBalance: false,
} as const

const USER: UserInfo = {
    id: 'emp-1', userName: 'employee@worktrack.com', email: 'employee@worktrack.com',
    displayName: 'Andreas Georgiou', imageUrl: '', roles: ['Employee'], departmentId: 2,
}

const PROFILE: EmployeeProfile = {
    id: 'pr1', userId: USER.id, displayName: USER.displayName, departmentId: 2,
    managerId: null, annualLeaveEntitlement: 25, leaveBalance: 25,
    jobTitle: null, employmentStartDate: null, createdAt: '2026-01-01T00:00:00',
}


/**
 * Coverage is mandatory for an Employee (CoverageRule), so every path to submit
 * has to nominate somebody first — one colleague, chosen by the render helper.
 */
const TEAMMATE: Teammate = { userId: 'u-delegate', displayName: 'Maria Ioannou', jobTitle: 'Accountant', departmentId: 2 }

const ENTITLEMENTS: ChildLeaveEntitlementSummary = {
    leaveTypeId: PATERNITY_LEAVE_TYPE.id,
    leaveTypeName: PATERNITY_LEAVE_TYPE.name,
    eligibleChildCount: 1,
    totalRemainingDays: 90,
    thisYearCapDays: 25,
    thisYearRemainingDays: 25,
    children: [
        {
            childId: 'child-1', name: 'Andreas Jr', dateOfBirth: '2019-03-04', ageYears: 7,
            isEligible: true, lastEligibleDate: '2034-03-03',
            totalDays: 90, totalWeeks: 18, usedDays: 0, remainingDays: 90,
            thisYearCapDays: 25, thisYearUsedDays: 0, thisYearRemainingDays: 25,
            leaveYearStart: '2026-01-01T00:00:00', leaveYearEnd: '2026-12-31T00:00:00',
        },
    ],
}

beforeEach(() => {
    vi.clearAllMocks()
    api.getLeaveTypes.mockResolvedValue([ANNUAL_LEAVE_TYPE, PATERNITY_LEAVE_TYPE] as never)
    api.getEmployeeProfiles.mockResolvedValue([PROFILE])
    api.getAnnualLeaves.mockResolvedValue([])
    api.getTeammates.mockResolvedValue([TEAMMATE])
    api.getHolidays.mockResolvedValue([])
    api.getAppSettings.mockResolvedValue({ leaveYearStartMonth: 1 } as never)
    api.getChildLeaveEntitlements.mockResolvedValue(ENTITLEMENTS)
    api.createAnnualLeave.mockResolvedValue('new-leave-id' as never)
})

async function renderPage() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <StoreProvider>
            <QueryClientProvider client={queryClient}>
                <ApplyLeavePage user={USER} />
            </QueryClientProvider>
        </StoreProvider>,
    )
    // The type cards only exist once the leave-type query settles, and the page
    // auto-selects Annual Leave at that point.
    await screen.findByRole('button', { name: /paternity leave/i })
    await nominateDelegate()
}

/**
 * Opens the coverage picker and nominates the one teammate the mock offers. The
 * picker button is matched by its subtitle, since "Choose a delegate" is also how
 * the submit button reads while cover is missing. Then waits for the picker
 * dialog to have gone: while it is open MUI marks the rest of the page
 * aria-hidden, and role queries against the form would find nothing.
 */
async function nominateDelegate() {
    fireEvent.click(screen.getByRole('button', { name: /click to pick a teammate/i }))
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(TEAMMATE.displayName) }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await screen.findByLabelText(/handover note/i)
}

/**
 * The first pair of consecutive weekdays in the displayed (current) month. Computed
 * rather than hard-coded because the calendar opens on whatever month today is in,
 * and weekend cells are not clickable. Holidays are mocked away as an empty list.
 */
function consecutiveWeekdays() {
    const now = new Date()
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
    const isWeekday = (day: number) => {
        const dow = new Date(now.getFullYear(), now.getMonth(), day).getDay()
        return dow !== 0 && dow !== 6
    }
    for (let day = 1; day < daysInMonth; day++) {
        if (isWeekday(day) && isWeekday(day + 1)) return [String(day), String(day + 1)] as const
    }
    throw new Error('No consecutive weekdays in the current month — impossible, but fail loudly.')
}

/** Day cells are plain divs holding the day number, so scope the query to the calendar. */
function pickDates() {
    const calendar = screen.getByText('Mon').parentElement!.parentElement!
    const [start, end] = consecutiveWeekdays()
    fireEvent.click(within(calendar).getByText(start))
    fireEvent.click(within(calendar).getByText(end))
}

/**
 * The children are a grid of cards, not a dropdown. When more than one child
 * qualifies the cards are buttons and this clicks one; when only one does, the
 * picker has already chosen them and the card is read-only — so awaiting it is
 * just waiting for that to have happened.
 */
async function chooseChild(name: RegExp) {
    // The child's name also turns up in the picker caption and the over-cap
    // warning, so prefer the match that sits inside a card.
    const matches = await screen.findAllByText(name)
    const button = matches.map((match) => match.closest('button')).find(Boolean)
    if (button) fireEvent.click(button)
}

/** Two children young enough to qualify, so there is a choice to be made. */
function twoEligibleChildren(): ChildLeaveEntitlementSummary {
    return {
        ...ENTITLEMENTS,
        eligibleChildCount: 2,
        totalRemainingDays: 180,
        children: [
            ENTITLEMENTS.children[0],
            { ...ENTITLEMENTS.children[0], childId: 'child-2', name: 'Sofia' },
        ],
    }
}

describe('ApplyLeavePage — per-child leave', () => {
    it('sends the chosen child with a paternity request', async () => {
        await renderPage()

        fireEvent.click(screen.getByRole('button', { name: /paternity leave/i }))
        pickDates()
        await chooseChild(/Andreas Jr/)

        fireEvent.click(await screen.findByRole('button', { name: /submit for approval/i }))

        await waitFor(() => expect(api.createAnnualLeave).toHaveBeenCalledTimes(1))
        expect(api.createAnnualLeave).toHaveBeenCalledWith(
            expect.objectContaining({
                employeeId: USER.id,
                leaveTypeId: PATERNITY_LEAVE_TYPE.id,
                // The whole point: without this the server refuses the request with
                // "Select the child this Paternity Leave is for."
                childId: 'child-1',
            }),
        )
    })

    it('shows no child picker, and sends no child, for a type with no per-child entitlement', async () => {
        await renderPage()

        // Annual Leave is the page's default selection.
        pickDates()

        expect(screen.queryByRole('button', { name: /Andreas Jr/ })).not.toBeInTheDocument()

        fireEvent.click(await screen.findByRole('button', { name: /submit for approval/i }))

        await waitFor(() => expect(api.createAnnualLeave).toHaveBeenCalledTimes(1))
        expect(api.createAnnualLeave).toHaveBeenCalledWith(
            expect.objectContaining({ leaveTypeId: ANNUAL_LEAVE_TYPE.id }),
        )
        expect(api.createAnnualLeave.mock.calls[0][0].childId).toBeUndefined()
    })

    /**
     * Dates alone are not enough for a per-child type, and the button used to say
     * "Pick dates to continue" once they were picked — the one instruction that could
     * not help.
     */
    /**
     * Even with two children qualifying the form never asks. The cards are read
     * only, so the picker charges the request to one of them — see
     * `ChildLeavePicker`, which takes whichever entitlement expires soonest — and
     * submit unlocks on the dates alone.
     */
    it('never asks for a child, even when several qualify', async () => {
        api.getChildLeaveEntitlements.mockResolvedValue(twoEligibleChildren())
        await renderPage()

        fireEvent.click(screen.getByRole('button', { name: /paternity leave/i }))
        pickDates()

        await waitFor(() =>
            expect(screen.getByRole('button', { name: /submit for approval/i })).not.toBeDisabled(),
        )
        expect(screen.queryByRole('button', { name: /select a child to continue/i })).not.toBeInTheDocument()
    })

    /**
     * With only one child qualifying there is nothing to decide, so the picker
     * decides it and the form never asks. The step was previously a click that
     * could only be made one way.
     */
    it('never asks for a child when only one qualifies', async () => {
        await renderPage()

        fireEvent.click(screen.getByRole('button', { name: /paternity leave/i }))
        pickDates()

        await waitFor(() =>
            expect(screen.getByRole('button', { name: /submit for approval/i })).not.toBeDisabled(),
        )
        expect(screen.queryByRole('button', { name: /select a child to continue/i })).not.toBeInTheDocument()
    })

    /**
     * This used to assert that the picker reported itself blocked and submit went
     * grey — an employee with no children could select Paternity Leave and be
     * stopped at the child field. They can no longer select it at all: the type is
     * not offered without an eligible child (see the eligibility tests below), so
     * the stronger guarantee replaces the weaker one.
     *
     * The blocked-picker path itself is still live and still tested, in
     * `ChildLeavePicker.test.tsx` — `AnnualLeaveForm` renders the picker on the
     * admin on-behalf path, where the type list is deliberately not filtered.
     */
    it('does not offer a per-child type at all when no children are on file', async () => {
        api.getChildLeaveEntitlements.mockResolvedValue({
            ...ENTITLEMENTS, eligibleChildCount: 0, totalRemainingDays: 0, children: [],
        })

        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <StoreProvider>
                <QueryClientProvider client={queryClient}>
                    <ApplyLeavePage user={USER} />
                </QueryClientProvider>
            </StoreProvider>,
        )
        await screen.findByRole('button', { name: /annual leave/i })

        await waitFor(() => expect(api.getChildLeaveEntitlements).toHaveBeenCalled())
        expect(screen.queryByRole('button', { name: /paternity leave/i })).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /Andreas Jr/ })).not.toBeInTheDocument()
    })

    /**
     * A child chosen for a per-child type must not ride along on a request for a
     * type that has none — the server would clear it anyway, and sending it invites
     * the ledger to charge a child for leave never taken against the per-child cap.
     */
    it('sends no child once the leave type is switched away from a per-child one', async () => {
        await renderPage()

        fireEvent.click(screen.getByRole('button', { name: /paternity leave/i }))
        pickDates()
        await chooseChild(/Andreas Jr/)

        fireEvent.click(screen.getByRole('button', { name: /annual leave/i }))
        await waitFor(() =>
            expect(screen.queryByRole('button', { name: /Andreas Jr/ })).not.toBeInTheDocument(),
        )

        fireEvent.click(await screen.findByRole('button', { name: /submit for approval/i }))

        await waitFor(() => expect(api.createAnnualLeave).toHaveBeenCalledTimes(1))
        expect(api.createAnnualLeave).toHaveBeenCalledWith(
            expect.objectContaining({ leaveTypeId: ANNUAL_LEAVE_TYPE.id }),
        )
        expect(api.createAnnualLeave.mock.calls[0][0].childId).toBeUndefined()
    })
})

/**
 * Maternity and Paternity Leave are offered on two facts about the employee:
 * their recorded gender, and whether they have a child young enough to qualify.
 *
 * The server refuses a mismatched request either way
 * (`ParentalLeaveEligibility`), so these tests are about not offering a card that
 * can only end in a refusal — and, just as much, about not withholding one from
 * somebody entitled to it. The last case is the one that matters most: gender is
 * null on every account predating the field, and reading that as "neither" would
 * quietly strip parental leave from the whole company.
 */
describe('ApplyLeavePage — who is offered parental leave', () => {
    const maternityCard = () => screen.queryByRole('button', { name: /maternity leave/i })
    const paternityCard = () => screen.queryByRole('button', { name: /paternity leave/i })

    /**
     * Waits on Annual Leave rather than a parental card, since which of those
     * render is the thing under test. It is always offered and is the page's
     * default selection, so its presence means the type list has settled.
     */
    async function renderFor(gender: UserInfo['gender'], eligibleChildren = 1) {
        api.getLeaveTypes.mockResolvedValue(
            [ANNUAL_LEAVE_TYPE, MATERNITY_LEAVE_TYPE, PATERNITY_LEAVE_TYPE] as never,
        )
        api.getChildLeaveEntitlements.mockResolvedValue({
            ...ENTITLEMENTS,
            eligibleChildCount: eligibleChildren,
            children: eligibleChildren > 0
                ? ENTITLEMENTS.children
                : ENTITLEMENTS.children.map((child) => ({ ...child, isEligible: false, remainingDays: 0 })),
        })

        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <StoreProvider>
                <QueryClientProvider client={queryClient}>
                    <ApplyLeavePage user={{ ...USER, gender }} />
                </QueryClientProvider>
            </StoreProvider>,
        )
        await screen.findByRole('button', { name: /annual leave/i })
        await nominateDelegate()
        // The parental cards depend on the entitlements query too, so let it settle
        // before asserting on their absence.
        await waitFor(() => expect(api.getChildLeaveEntitlements).toHaveBeenCalled())
    }

    it('offers a female employee maternity leave and not paternity leave', async () => {
        await renderFor('Female')

        expect(maternityCard()).toBeInTheDocument()
        await waitFor(() => expect(paternityCard()).not.toBeInTheDocument())
    })

    it('offers a male employee paternity leave and not maternity leave', async () => {
        await renderFor('Male')

        expect(paternityCard()).toBeInTheDocument()
        await waitFor(() => expect(maternityCard()).not.toBeInTheDocument())
    })

    it('offers neither type to an employee with no eligible children', async () => {
        await renderFor('Female', 0)

        await waitFor(() => expect(maternityCard()).not.toBeInTheDocument())
        expect(paternityCard()).not.toBeInTheDocument()
    })

    it('offers both types when the gender was never recorded', async () => {
        await renderFor(null)

        expect(maternityCard()).toBeInTheDocument()
        expect(paternityCard()).toBeInTheDocument()
    })

    /**
     * The filter must not break the type it leaves standing. Maternity Leave keeps
     * no per-child ledger, so it asks for no child — the request is the ordinary
     * one, against a card that is only on screen because of the rule above.
     */
    it('lets a female employee file the maternity leave she is offered', async () => {
        await renderFor('Female')

        fireEvent.click(maternityCard()!)
        pickDates()

        fireEvent.click(await screen.findByRole('button', { name: /submit for approval/i }))

        await waitFor(() => expect(api.createAnnualLeave).toHaveBeenCalledTimes(1))
        expect(api.createAnnualLeave).toHaveBeenCalledWith(
            expect.objectContaining({ leaveTypeId: MATERNITY_LEAVE_TYPE.id }),
        )
    })
})

/**
 * The page has two ledgers to answer to and used to know only one. `isInsufficient`
 * is gated on `affectsBalance`, which is false for a per-child type — so a paternity
 * request for more days than the child has left sailed past submit and the summary
 * announced "All clear — plenty of balance", meaning the pooled annual balance it
 * had not touched.
 *
 * The server refuses these (`CheckPerChildEntitlementAsync` enforces both the
 * lifetime and the yearly cap at creation), so the only question was whether the
 * user found out here or after pressing a button.
 */
describe('ApplyLeavePage — the per-child cap gates submit', () => {
    /** The ledger with `remaining` business days left for the one child, both caps. */
    function withRemaining(remaining: number) {
        api.getChildLeaveEntitlements.mockResolvedValue({
            ...ENTITLEMENTS,
            totalRemainingDays: remaining,
            thisYearRemainingDays: remaining,
            children: [{
                ...ENTITLEMENTS.children[0],
                usedDays: 90 - remaining,
                remainingDays: remaining,
                thisYearRemainingDays: remaining,
            }],
        })
    }

    /** Selects paternity leave and picks two consecutive weekdays — two business days. */
    async function requestTwoDaysOfPaternityLeave() {
        await renderPage()
        fireEvent.click(screen.getByRole('button', { name: /paternity leave/i }))
        pickDates()
        await chooseChild(/Andreas Jr/)
    }

    it('disables submit when the request is longer than the child has left', async () => {
        withRemaining(1)

        await requestTwoDaysOfPaternityLeave()

        await waitFor(() => {
            const submit = screen.getByRole('button', { name: /submit for approval|to continue/i })
            expect(submit).toBeDisabled()
        })
        expect(api.createAnnualLeave).not.toHaveBeenCalled()
    })

    it('says whose entitlement is short, and by how much', async () => {
        withRemaining(1)

        await requestTwoDaysOfPaternityLeave()

        const warning = await screen.findByText(/not enough paternity leave/i)
        expect(warning.parentElement?.textContent).toMatch(/Andreas Jr/)
        expect(warning.parentElement?.textContent).toMatch(/1 day left/)
    })

    /** The reassurance was the worst part: it described a ledger the request never touched. */
    it('does not call a request the server will refuse "all clear"', async () => {
        withRemaining(1)

        await requestTwoDaysOfPaternityLeave()

        await waitFor(() => expect(screen.getByText(/not enough paternity leave/i)).toBeInTheDocument())
        expect(screen.queryByText(/all clear/i)).not.toBeInTheDocument()
    })

    it('still allows a request that fits inside what is left', async () => {
        withRemaining(5)

        await requestTwoDaysOfPaternityLeave()

        await waitFor(() =>
            expect(screen.getByRole('button', { name: /submit for approval/i })).not.toBeDisabled(),
        )
        expect(screen.queryByText(/not enough paternity leave/i)).not.toBeInTheDocument()
    })

    /**
     * The yearly cap is the tighter of the two here. Quoting the lifetime remainder
     * while the year's is exhausted would promise days the server refuses.
     */
    it('measures against the yearly cap when it is the tighter one', async () => {
        api.getChildLeaveEntitlements.mockResolvedValue({
            ...ENTITLEMENTS,
            children: [{
                ...ENTITLEMENTS.children[0],
                remainingDays: 90,
                thisYearUsedDays: 24,
                thisYearRemainingDays: 1,
            }],
        })

        await requestTwoDaysOfPaternityLeave()

        await waitFor(() => {
            const submit = screen.getByRole('button', { name: /submit for approval|to continue/i })
            expect(submit).toBeDisabled()
        })
    })
})

/**
 * The summary panel quotes one balance, and for a per-child type it quoted the
 * wrong one: "Balance after 23 / 23", the pooled annual balance, beside a paternity
 * request that does not touch it.
 *
 * What belongs there is the per-child ledger, totalled over **every eligible
 * child** — that is what the employee has to spend on this type. It does not
 * depend on which child is selected: two children under 15 are worth two lots of
 * the entitlement whether or not one of them has been picked yet. Which child a
 * particular request is charged to is the over-cap warning's business, not this
 * row's.
 */
describe('ApplyLeavePage — the summary quotes the ledger the request draws on', () => {
    /** Two eligible children, 90 days each — 180 between them. */
    const TWO_CHILDREN: ChildLeaveEntitlementSummary = {
        ...ENTITLEMENTS,
        eligibleChildCount: 2,
        totalRemainingDays: 180,
        children: [
            ENTITLEMENTS.children[0],
            {
                ...ENTITLEMENTS.children[0],
                childId: 'child-2',
                name: 'Maria',
                dateOfBirth: '2014-02-11',
                ageYears: 12,
            },
        ],
    }

    it('totals every eligible child, not just the one picked', async () => {
        api.getChildLeaveEntitlements.mockResolvedValue(TWO_CHILDREN)
        await renderPage()

        fireEvent.click(screen.getByRole('button', { name: /paternity leave/i }))
        pickDates()
        await chooseChild(/Andreas Jr/)

        // 2 children x 90 days = 180, less the 2 business days requested.
        const row = await screen.findByText(/balance after/i)
        await waitFor(() => expect(row.nextElementSibling?.textContent).toBe('178 / 180'))
    })

    /**
     * The reason this row is not per-child: before a child is picked it still has
     * something true to say. It used to fall through to the annual pool here, and
     * then briefly to a bare 0 — both of which understate what the employee has.
     */
    it('quotes the same total before any child has been picked', async () => {
        api.getChildLeaveEntitlements.mockResolvedValue(TWO_CHILDREN)
        await renderPage()

        fireEvent.click(screen.getByRole('button', { name: /paternity leave/i }))
        pickDates()

        const row = await screen.findByText(/balance after/i)
        await waitFor(() => expect(row.nextElementSibling?.textContent).toBe('178 / 180'))
    })

    /** An aged-out child is worth nothing, so they must not inflate the total. */
    it('leaves an ineligible child out of the total', async () => {
        api.getChildLeaveEntitlements.mockResolvedValue({
            ...TWO_CHILDREN,
            eligibleChildCount: 1,
            totalRemainingDays: 90,
            children: [
                TWO_CHILDREN.children[0],
                { ...TWO_CHILDREN.children[1], isEligible: false, remainingDays: 0, thisYearRemainingDays: 0 },
            ],
        })
        await renderPage()

        fireEvent.click(screen.getByRole('button', { name: /paternity leave/i }))
        pickDates()

        const row = await screen.findByText(/balance after/i)
        await waitFor(() => expect(row.nextElementSibling?.textContent).toBe('88 / 90'))
    })

    it('still quotes the annual pool for an ordinary type', async () => {
        await renderPage()

        // Annual Leave is the default selection: 25 entitlement, 2 days requested.
        pickDates()

        const row = await screen.findByText('Balance after')
        await waitFor(() => expect(row.nextElementSibling?.textContent).toBe('23 / 25'))
    })
})

/**
 * A type that does not draw on the pooled annual balance still has an allowance
 * of its own — Leave Types gives Military Leave 2 days a year — and the page
 * used to say nothing about it: the card showed no figure at all, and the summary
 * quoted the *annual* pool ("Balance after 11 / 13.5") beside a request that does
 * not touch it, with "Days deducted 0 (unpaid)" under a paid type. My Leave and
 * the Dashboard already measure such a type against its own allowance through
 * `buildLeaveBalanceRows`; this is the apply page catching up.
 *
 * The server never enforces a non-balance allowance (see "Only the balance type's
 * pro-rating is enforced" in CLAUDE.md), so going over it is a warning, never a
 * disabled submit — the request is one the API will accept.
 */
describe('ApplyLeavePage — a non-balance type is measured against its own allowance', () => {
    const MILITARY_LEAVE_TYPE = {
        ...ANNUAL_LEAVE_TYPE, id: 6, name: 'Military Leave', colorKey: 'military',
        affectsBalance: false, defaultAllowance: 2,
    } as const

    /** A type with no allowance at all: nothing to count down, so nothing to quote. */
    const BEREAVEMENT_LEAVE_TYPE = {
        ...ANNUAL_LEAVE_TYPE, id: 7, name: 'Bereavement', colorKey: 'bereavement',
        affectsBalance: false, defaultAllowance: 0,
    } as const

    function summaryRow(label: string | RegExp) {
        return screen.getByText(label).nextElementSibling?.textContent
    }

    beforeEach(() => {
        api.getLeaveTypes.mockResolvedValue([ANNUAL_LEAVE_TYPE, MILITARY_LEAVE_TYPE, BEREAVEMENT_LEAVE_TYPE] as never)
    })

    async function renderWithMilitary() {
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <StoreProvider>
                <QueryClientProvider client={queryClient}>
                    <ApplyLeavePage user={USER} />
                </QueryClientProvider>
            </StoreProvider>,
        )
        const card = await screen.findByRole('button', { name: /military leave/i })
        await nominateDelegate()
        return card
    }

    it("shows the type's own remaining balance on its card", async () => {
        const card = await renderWithMilitary()

        expect(card.textContent).toMatch(/2\/2/)
    })

    it('counts leave already taken on that type, and nothing else, against it', async () => {
        const year = new Date().getFullYear()
        api.getAnnualLeaves.mockResolvedValue([
            {
                id: 'l1', employeeId: USER.id, leaveTypeId: MILITARY_LEAVE_TYPE.id, status: 'Approved',
                startDate: `${year}-02-02`, endDate: `${year}-02-02`, totalDays: 1,
            },
            // A sick day is not a military day, and must not eat the 2.
            {
                id: 'l2', employeeId: USER.id, leaveTypeId: 99, status: 'Approved',
                startDate: `${year}-02-03`, endDate: `${year}-02-03`, totalDays: 1,
            },
        ] as never)

        const card = await renderWithMilitary()

        await waitFor(() => expect(card.textContent).toMatch(/1\/2/))
    })

    it('charges the request to that allowance in the summary', async () => {
        const card = await renderWithMilitary()
        fireEvent.click(card)
        pickDates()

        await waitFor(() => expect(summaryRow('Balance after')).toBe('0 / 2'))
        expect(summaryRow('Days deducted')).toBe('2')
        expect(screen.queryByText(/unpaid/i)).not.toBeInTheDocument()
        expect(screen.getByText(/deducted from your military leave allowance/i)).toBeInTheDocument()
    })

    it('warns when the request is longer than the allowance, but still lets it be filed', async () => {
        const card = await renderWithMilitary()
        fireEvent.click(card)

        // Three consecutive weekdays: one more than the 2-day allowance.
        const calendar = screen.getByText('Mon').parentElement!.parentElement!
        const now = new Date()
        const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
        const isWeekday = (day: number) => {
            const dow = new Date(now.getFullYear(), now.getMonth(), day).getDay()
            return dow !== 0 && dow !== 6
        }
        let start = 1
        while (!(isWeekday(start) && isWeekday(start + 1) && isWeekday(start + 2)) && start + 2 <= daysInMonth) start++
        fireEvent.click(within(calendar).getByText(String(start)))
        fireEvent.click(within(calendar).getByText(String(start + 2)))

        await waitFor(() => expect(summaryRow('Balance after')).toBe('0 / 2'))
        expect(screen.getByText(/over your military leave allowance/i)).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /submit for approval/i })).not.toBeDisabled()
        // The pooled check is what disables submit, and this request never touched the pool.
        expect(screen.queryByText(/not enough balance/i)).not.toBeInTheDocument()
    })

    it('never quotes the annual pool for a type with no allowance of its own', async () => {
        await renderWithMilitary()
        fireEvent.click(screen.getByRole('button', { name: /bereavement/i }))
        pickDates()

        await waitFor(() => expect(summaryRow('Days deducted')).toBe('0 (not deducted)'))
        expect(summaryRow('Balance after')).not.toMatch(/25/)
        expect(screen.getByRole('button', { name: /bereavement/i }).textContent).not.toMatch(/\//)
    })
})

/**
 * The server refuses a request overlapping the employee's own pending or approved
 * leave (CreateAnnualLeaveRequestValidator), but the calendar used to mark only
 * teammates — so a day already approved could be picked again, charged a second
 * time in the summary, and submitted into a refusal.
 */
describe('ApplyLeavePage — days already booked', () => {
    /** Three consecutive weekdays in the displayed month, as ISO dates and day labels. */
    function threeWeekdays() {
        const now = new Date()
        const y = now.getFullYear()
        const m = now.getMonth()
        const isWeekday = (day: number) => {
            const dow = new Date(y, m, day).getDay()
            return dow !== 0 && dow !== 6
        }
        let day = 1
        while (!(isWeekday(day) && isWeekday(day + 1) && isWeekday(day + 2))) day++
        const iso = (d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
        return { days: [day, day + 1, day + 2].map(String), isos: [iso(day), iso(day + 1), iso(day + 2)] }
    }

    function bookOwnLeave(iso: string, status: 'Approved' | 'Pending') {
        api.getAnnualLeaves.mockResolvedValue([{
            id: 'mine', employeeId: USER.id, leaveTypeId: ANNUAL_LEAVE_TYPE.id, status,
            startDate: `${iso}T00:00:00`, endDate: `${iso}T00:00:00`, totalDays: 1,
        }] as never)
    }

    const calendar = () => screen.getByText('Mon').parentElement!.parentElement!

    it('does not let an approved day be picked again', async () => {
        const { days, isos } = threeWeekdays()
        bookOwnLeave(isos[0], 'Approved')
        await renderPage()

        const cell = await waitFor(() => {
            const el = within(calendar()).getByText(days[0])
            expect(el).toHaveAttribute('data-own-leave', 'approved')
            return el
        })
        fireEvent.click(cell)

        expect(screen.getByText('Start date').nextElementSibling?.textContent).toBe('—')
    })

    it('holds submit for a range spanning a pending request', async () => {
        const { days, isos } = threeWeekdays()
        bookOwnLeave(isos[1], 'Pending')
        await renderPage()

        await waitFor(() =>
            expect(within(calendar()).getByText(days[1])).toHaveAttribute('data-own-leave', 'pending'))
        fireEvent.click(within(calendar()).getByText(days[0]))
        fireEvent.click(within(calendar()).getByText(days[2]))

        expect(await screen.findByText(/already booked\./i)).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /pick dates you have not booked/i })).toBeDisabled()
        expect(screen.queryByText(/all clear/i)).not.toBeInTheDocument()
    })

    it("does not treat a teammate's leave, or a rejected request, as booked", async () => {
        const { days, isos } = threeWeekdays()
        api.getAnnualLeaves.mockResolvedValue([
            { id: 't', employeeId: TEAMMATE.userId, employeeName: TEAMMATE.displayName, leaveTypeId: 1, status: 'Approved',
              startDate: `${isos[0]}T00:00:00`, endDate: `${isos[1]}T00:00:00`, totalDays: 2 },
            { id: 'r', employeeId: USER.id, leaveTypeId: 1, status: 'Rejected',
              startDate: `${isos[0]}T00:00:00`, endDate: `${isos[1]}T00:00:00`, totalDays: 2 },
        ] as never)
        await renderPage()

        fireEvent.click(within(calendar()).getByText(days[0]))
        fireEvent.click(within(calendar()).getByText(days[1]))

        await waitFor(() =>
            expect(screen.getByRole('button', { name: /submit for approval/i })).not.toBeDisabled())
    })
})

/**
 * The minimum-service half of the same filter the parental tests above pin. A
 * type wanting N months of service is hidden from an employee whose start date is
 * less than N months ago, and appears once they have served them. The server
 * refuses the request either way (`MinimumServiceRule`); this is what makes the
 * card the employee sees agree with it.
 */
describe('ApplyLeavePage minimum service', () => {
    const UNPAID_LEAVE_TYPE = {
        ...ANNUAL_LEAVE_TYPE, id: 5, name: 'Unpaid Leave', colorKey: 'unpaid', minServiceMonths: 12,
    } as const

    function monthsAgo(months: number): string {
        const date = new Date()
        date.setDate(1)
        date.setMonth(date.getMonth() - months)
        return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-01`
    }

    const unpaidCard = () => screen.queryByRole('button', { name: /unpaid leave/i })

    async function renderStarted(employmentStartDate: string | null) {
        api.getLeaveTypes.mockResolvedValue([ANNUAL_LEAVE_TYPE, UNPAID_LEAVE_TYPE] as never)

        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        render(
            <StoreProvider>
                <QueryClientProvider client={queryClient}>
                    <ApplyLeavePage user={{ ...USER, employmentStartDate }} />
                </QueryClientProvider>
            </StoreProvider>,
        )
        await screen.findByRole('button', { name: /annual leave/i })
    }

    it('hides a type wanting more service than the employee has', async () => {
        await renderStarted(monthsAgo(2))

        expect(unpaidCard()).not.toBeInTheDocument()
    })

    it('offers it once the employee has served the months', async () => {
        await renderStarted(monthsAgo(18))

        expect(unpaidCard()).toBeInTheDocument()
    })

    // Nobody recorded it — the same reading the server gives: not "started today".
    it('offers it to an employee with no recorded start date', async () => {
        await renderStarted(null)

        expect(unpaidCard()).toBeInTheDocument()
    })
})
