import { useEffect, useMemo, useRef, useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import CircularProgress from '@mui/material/CircularProgress'
import { currentYearEntitlement, proRateFirstYearAllowance } from '../../lib/leave-allowance'
import { leaveYearBoundsOf, leaveYearKeyOf, pooledBalancesByLeaveYear, tightestLeaveYear } from '../../lib/leave-year-balance'
import { buildLeaveBalanceRows, type LeaveBalanceRow } from '../../lib/leave-balance-rows'
import { useLeavesInLeaveYear } from '../../lib/use-leaves-in-leave-year'
import { createAnnualLeave, getAnnualLeaves, getAppSettings, getChildLeaveEntitlements, getEmployeeProfiles, getHolidays, getLeaveTypes, getTeammates, uploadCoverageHandover, uploadLeaveEvidence } from '../../lib/api'
import { COVERAGE_NOTE_MAX_LENGTH, COVERAGE_REQUIRED_MESSAGE, isCoverageRequired } from '../../lib/coverage'
import { autoApproves, isOpenStatus } from '../../lib/approval-stage'
import { isLeaveTypeOffered, isParentalLeaveType } from '../../lib/parental-leave'
import { attachmentRequirement, isAttachmentBlockingSubmit, isAttachmentMissing, isAttachmentOffered } from '../../lib/attachment-policy'
import { earliestStartDate, leaveYearBoundaryError, leaveYearLastDay, maxConsecutiveError, noticeError } from '../../lib/leave-limits'
import { chargeableDays, collapseToHalfDay, durationLabel, isHalfDay, isHalfDayOffered, type LeaveDurationValue } from '../../lib/half-day'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import { useStore } from '../../lib/mobx'
import { AppDialog, AppDialogActions, AppDialogContent, AppDialogTitle, cancelBtnSx } from '../ui'
import Button from '@mui/material/Button'
import ChildLeavePicker from './ChildLeavePicker'
import { iconForLeaveType } from './leave-icons'
import type { LeaveType, Teammate, UserInfo } from '../../lib/types'
import { softBg, type SxColor } from '../../lib/theme-tokens'
import type { Theme } from '@mui/material/styles'

/**
 * Built per render of the page rather than declared once, because `childId` is
 * required only when the *selected* leave type carries a per-child entitlement —
 * which is a fact about the leave-type list, loaded at runtime.
 *
 * The requirement is expressed in `superRefine` against the form's own
 * `leaveTypeId`, exactly as `buildAnnualLeaveSchema` does, and deliberately not as
 * a precomputed boolean: the schema has to exist before `useForm`, while such a
 * flag could only come from the form's own watched value.
 */
function buildApplyLeaveSchema(perChildLeaveTypeIds: number[], coverageRequired: boolean) {
    return z
        .object({
            leaveTypeId: z.number().int().positive('Choose a leave type to continue.'),
            // The server's own member names, so the value goes into the payload
            // untranslated. They used to be 'full' | 'half-am' | 'half-pm', which
            // was free to drift because nothing ever sent them anywhere.
            duration: z.enum(['Full', 'HalfDayMorning', 'HalfDayAfternoon']),
            startDate: z.string().min(1, 'Pick a start date on the calendar.'),
            endDate: z.string().min(1, 'Pick an end date on the calendar.'),
            reason: z.string().max(500, 'Reason must be 500 characters or fewer.').optional(),
            delegateId: z.string().optional(),
            coverageNote: z
                .string()
                .max(COVERAGE_NOTE_MAX_LENGTH, `The handover note must be ${COVERAGE_NOTE_MAX_LENGTH} characters or fewer.`)
                .optional(),
            childId: z.string().optional(),
        })
        .superRefine((data, ctx) => {
            // Mirrors CoverageRule: mandatory for an Employee or a Manager. Also
            // gates the submit button below, so this is the belt to its braces.
            if (coverageRequired && !data.delegateId?.trim()) {
                ctx.addIssue({ code: 'custom', path: ['delegateId'], message: COVERAGE_REQUIRED_MESSAGE })
            }

            if (perChildLeaveTypeIds.includes(data.leaveTypeId) && !data.childId) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['childId'],
                    message: 'Please select the child this leave is for.',
                })
            }

            if (data.startDate && data.endDate && data.endDate < data.startDate) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['endDate'],
                    message: 'End date must be on or after the start date.',
                })
            }
        })
}

type ApplyLeaveFormValues = z.infer<ReturnType<typeof buildApplyLeaveSchema>>
type FileKind = 'pdf' | 'img' | 'doc' | 'other'

interface StagedFile {
    file: File
    name: string
    size: number
    kind: FileKind
    previewUrl: string | null
}

const MAX_FILE_BYTES = 10 * 1024 * 1024
const ALLOWED_MIME = [
    'application/pdf',
    'image/jpeg', 'image/png', 'image/heic', 'image/webp',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]

/* Word and Excel both read as 'doc': one icon, one label, and the server tells
   them apart by their bytes (FileSignatureValidator). */
function classifyFile(file: File): FileKind {
    if (file.type.startsWith('image/')) return 'img'
    if (file.type === 'application/pdf') return 'pdf'
    if (file.type.includes('word') || file.type.includes('excel') || file.type.includes('spreadsheet')
        || /\.(docx?|xlsx?)$/i.test(file.name)) return 'doc'
    return 'other'
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}


const QUICK_REASONS = [
    'Family vacation — booked in advance.',
    'Medical appointment.',
    'Personal matter.',
    'Wedding / family event.',
]

const QUICK_REASON_LABELS = ['Family vacation', 'Medical appointment', 'Personal matter', 'Family event']

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function isoDate(d: Date): string {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
}

function workingDaysBetween(startIso: string, endIso: string, holidays?: Set<string>): number {
    if (!startIso || !endIso) return 0
    const s = new Date(startIso)
    const e = new Date(endIso)
    if (e < s) return 0
    let count = 0
    const curr = new Date(s)
    while (curr <= e) {
        const dow = curr.getDay()
        const iso = isoDate(curr)
        if (dow !== 0 && dow !== 6 && !holidays?.has(iso)) count++
        curr.setDate(curr.getDate() + 1)
    }
    return count
}

function daysNotice(startIso: string): number {
    if (!startIso) return 0
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const s = new Date(startIso)
    s.setHours(0, 0, 0, 0)
    return Math.round((s.getTime() - today.getTime()) / 86_400_000)
}

function formatDate(iso: string): string {
    if (!iso) return '—'
    const d = new Date(iso)
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

function nextWorkingDay(iso: string, holidays?: Set<string>): string {
    if (!iso) return '—'
    const d = new Date(iso)
    d.setDate(d.getDate() + 1)
    while (d.getDay() === 0 || d.getDay() === 6 || holidays?.has(isoDate(d))) {
        d.setDate(d.getDate() + 1)
    }
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

function descForLeaveType(name: string): string {
    const key = name.toLowerCase()
    if (key.includes('annual') || key.includes('vacation')) return 'Vacation, holidays'
    if (key.includes('sick')) return 'Illness, medical'
    if (key.includes('personal')) return 'Family, errands'
    if (key.includes('bereavement')) return 'Loss of loved one'
    if (key.includes('unpaid')) return 'No deduction from balance'
    if (key.includes('maternity') || key.includes('paternity') || key.includes('parental')) return 'New parent'
    return ''
}

function ApplyLeavePage({ user }: { user: UserInfo }) {
    const { uiStore } = useStore()
    const queryClient = useQueryClient()
    const today = new Date()

    /* Loaded before useForm because the schema depends on it: which leave types
       measure their entitlement per child decides when childId is required, and the
       schema has to exist by the time the form is created. */
    const { data: leaveTypes = [] } = useQuery({ queryKey: ['leaveTypes'], queryFn: getLeaveTypes })
    const activeLeaveTypes = useMemo(() => leaveTypes.filter((lt) => lt.isActive), [leaveTypes])
    const perChildLeaveTypeIds = useMemo(
        () => activeLeaveTypes.filter((lt) => lt.perChildEntitlement).map((lt) => lt.id),
        [activeLeaveTypes],
    )
    /* Whose leave this is decides whether cover is mandatory, and on this page
       that is always the signed-in user — an admin filing for somebody else uses
       AnnualLeaveForm. */
    const coverageRequired = isCoverageRequired(user.roles)
    const schema = useMemo(
        () => buildApplyLeaveSchema(perChildLeaveTypeIds, coverageRequired),
        [perChildLeaveTypeIds, coverageRequired],
    )

    /* Maternity and Paternity Leave are offered on the employee's recorded gender
       and on their having a child young enough to qualify, so the ledger is read
       here and not only inside the child picker.

       One query per parental type, because the two do not share a ledger: each
       configures its own weeks and its own cut-off age, so a 12-year-old can be
       eligible for paternity leave (under 15) and not for maternity leave (under
       4). Asking without naming a type gets whichever the server resolves first,
       which quoted one type's policy for the other.

       A parental type that carries no per-child entitlement of its own asks
       without a type id, matching the fallback `ParentalLeaveEligibility` makes on
       the server — otherwise the client would hide a type the API would accept.

       Keys match `ChildLeavePicker`'s, so the picker shares these requests rather
       than issuing its own. While one is in flight `eligibleChildCount` reads 0
       and that card stays hidden: hiding until known beats showing a card that
       vanishes a moment later, and the default selection — Annual Leave — is
       never one of the two. */
    const parentalLeaveTypes = useMemo(
        () => activeLeaveTypes.filter((lt) => isParentalLeaveType(lt.name)),
        [activeLeaveTypes],
    )
    const entitlementQueries = useQueries({
        queries: parentalLeaveTypes.map((lt) => {
            const ledgerTypeId = lt.perChildEntitlement ? lt.id : undefined
            return {
                queryKey: ['childLeaveEntitlements', 'me', ledgerTypeId ?? null],
                queryFn: () => getChildLeaveEntitlements(undefined, ledgerTypeId),
            }
        }),
    })
    const entitlementsByTypeId = useMemo(
        () => new Map(parentalLeaveTypes.map((lt, index) => [lt.id, entitlementQueries[index]?.data])),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- useQueries returns a new array each render; the data identities are what matter
        [parentalLeaveTypes, ...entitlementQueries.map((query) => query.data)],
    )

    const offeredLeaveTypes = useMemo(
        () => activeLeaveTypes.filter((lt) => isLeaveTypeOffered(
            lt,
            user.gender,
            (entitlementsByTypeId.get(lt.id)?.eligibleChildCount ?? 0) > 0,
            user.employmentStartDate,
        )),
        [activeLeaveTypes, user.gender, entitlementsByTypeId, user.employmentStartDate],
    )

    const {
        control,
        setValue,
        handleSubmit,
        formState: { errors },
    } = useForm<ApplyLeaveFormValues>({
        resolver: zodResolver(schema),
        mode: 'onChange',
        defaultValues: {
            leaveTypeId: 0,
            duration: 'Full',
            startDate: '',
            endDate: '',
            reason: '',
            delegateId: '',
            coverageNote: '',
            childId: '',
        },
    })

    const leaveTypeId = useWatch({ control, name: 'leaveTypeId' })
    const duration = useWatch({ control, name: 'duration' })
    const startDate = useWatch({ control, name: 'startDate' })
    const endDate = useWatch({ control, name: 'endDate' })
    const reason = useWatch({ control, name: 'reason' }) ?? ''
    const delegateId = useWatch({ control, name: 'delegateId' }) ?? ''
    const coverageNote = useWatch({ control, name: 'coverageNote' }) ?? ''
    const childId = useWatch({ control, name: 'childId' }) ?? ''

    const [calMonth, setCalMonth] = useState<number>(today.getMonth())
    const [calYear, setCalYear] = useState<number>(today.getFullYear())
    const [attachment, setAttachment] = useState<StagedFile | null>(null)
    const [uploadError, setUploadError] = useState<string | null>(null)
    const [isDragOver, setIsDragOver] = useState(false)
    const [delegatePickerOpen, setDelegatePickerOpen] = useState(false)
    const [delegateSearch, setDelegateSearch] = useState('')
    /* The handover document for the delegate. Staged like the evidence and
       uploaded on submit — to its own endpoint, since the delegate may read this
       back and must not thereby be able to read a doctor's note. */
    const [handoverFile, setHandoverFile] = useState<StagedFile | null>(null)
    const [handoverError, setHandoverError] = useState<string | null>(null)
    const handoverInputRef = useRef<HTMLInputElement>(null)
    /* Whether the child picker currently has no real choice to offer — the ledger
       failed to load, no children are on file, or none are eligible. Submit is
       disabled while it is set, so nobody is left pressing a button the server is
       certain to refuse. Cleared whenever the picker isn't the thing on screen. */
    const [childPickerBlocked, setChildPickerBlocked] = useState(false)
    const fileInputRef = useRef<HTMLInputElement>(null)

    const { data: profiles = [] } = useQuery({ queryKey: ['employeeProfiles'], queryFn: getEmployeeProfiles })
    const { data: allLeaves = [] } = useQuery({ queryKey: ['annualLeaves'], queryFn: getAnnualLeaves })
    // Wrapped, not passed bare: getTeammates now takes an optional user id, and
    // React Query would hand it the query context in that slot.
    const { data: teammates = [] } = useQuery({ queryKey: ['teammates'], queryFn: () => getTeammates() })
    // Only for the leave-year start month, which a non-balance type's first-year
    // pro-rating is measured from — see `buildLeaveBalanceRows`.
    const { data: settings } = useQuery({ queryKey: ['appSettings'], queryFn: getAppSettings })

    // Holidays for the displayed calendar year (and the selection year if different)
    const { data: holidaysCurrentYear = [] } = useQuery({
        queryKey: ['holidays', calYear],
        queryFn: () => getHolidays(calYear),
        staleTime: 60 * 60 * 1000,
    })
    const selectionYear = startDate ? Number(startDate.slice(0, 4)) : calYear
    const { data: holidaysSelectionYear = [] } = useQuery({
        queryKey: ['holidays', selectionYear],
        queryFn: () => getHolidays(selectionYear),
        enabled: selectionYear !== calYear,
        staleTime: 60 * 60 * 1000,
    })
    /* The end date's year too: a request over New Year runs into a year neither of
       the two above asked for, and without its holidays the summary counted 1 January
       as a working day while the server — which reads them — charged one day less. */
    const endYear = endDate ? Number(endDate.slice(0, 4)) : selectionYear
    const { data: holidaysEndYear = [] } = useQuery({
        queryKey: ['holidays', endYear],
        queryFn: () => getHolidays(endYear),
        enabled: endYear !== calYear && endYear !== selectionYear,
        staleTime: 60 * 60 * 1000,
    })

    const holidayMap = useMemo(() => {
        const map = new Map<string, string>()
        const add = (h: { date: string; localName: string; englishName: string }) => {
            const iso = h.date.slice(0, 10)
            map.set(iso, h.localName || h.englishName)
        }
        holidaysCurrentYear.forEach(add)
        holidaysSelectionYear.forEach(add)
        holidaysEndYear.forEach(add)
        return map
    }, [holidaysCurrentYear, holidaysSelectionYear, holidaysEndYear])
    const holidaySet = useMemo(() => new Set(holidayMap.keys()), [holidayMap])

    const myProfile = profiles.find((p) => p.userId === user.id)
    // This year's figure, pro-rated by the server for a mid-year joiner when the
    // balance type asks for it — what the API will actually approve up to.
    const entitlement = currentYearEntitlement(myProfile)

    // Approved leave charged to the current leave year, each carrying only the days
    // inside it — see `lib/leave-year-usage.ts`; the three balance pages share it.
    const myApproved = useMemo(
        () => allLeaves.filter((l) => l.employeeId === user.id && l.status === 'Approved'),
        [allLeaves, user.id])
    const approvedThisYear = useLeavesInLeaveYear(myApproved, today, settings?.leaveYearStartMonth ?? 1)

    /* One balance per offered type — the same rows My Leave and the Dashboard show,
       so the card here and the panel there cannot disagree. Every type is measured
       against the ledger it actually draws on: the pooled entitlement for the type
       flagged `affectsBalance`, the per-child ledger for a per-child type, and its
       own `defaultAllowance` for everything else. That last case is the one this
       page used to get wrong — a type outside the pool was treated as having no
       budget at all, so Military Leave's 2 days a year showed nowhere on its card
       and the summary quoted the *annual* pool beside a request that never touched
       it. `tracked` is false for a type whose allowance is 0, which has nothing to
       count down. */
    const balanceRows = useMemo(
        () => buildLeaveBalanceRows({
            leaveTypes: offeredLeaveTypes,
            approvedThisYear,
            entitlement,
            ledgerByTypeId: entitlementsByTypeId,
            firstYear: { employmentStartDate: myProfile?.employmentStartDate, leaveYearStartMonth: settings?.leaveYearStartMonth ?? 1 },
        }),
        [offeredLeaveTypes, approvedThisYear, entitlement, entitlementsByTypeId, myProfile?.employmentStartDate, settings?.leaveYearStartMonth],
    )
    const rowByTypeId = useMemo(() => new Map(balanceRows.map((row) => [row.id, row])), [balanceRows])

    /* Pooled usage: only leave charged to the pooled budget, which is what the API
       deducts. It used to sum every approved day whatever the type, so a sick day
       came off the annual figure on screen while the server left it alone. A row
       predating `leaveTypeId` is counted — it was annual leave before types existed. */
    const usedDays = useMemo(() => {
        const affectsBalance = new Set(activeLeaveTypes.filter((lt) => lt.affectsBalance).map((lt) => lt.id))
        return approvedThisYear
            .filter((l) => l.leaveTypeId == null || affectsBalance.has(l.leaveTypeId))
            .reduce((sum, l) => sum + l.totalDays, 0)
    }, [approvedThisYear, activeLeaveTypes])

    // Pick a sensible default leave type once data loads. From the offered list,
    // so the page never opens on a type it is about to stop showing.
    useEffect(() => {
        if (leaveTypeId === 0 && offeredLeaveTypes.length > 0) {
            const annual = offeredLeaveTypes.find((lt) => lt.name.toLowerCase().includes('annual')) ?? offeredLeaveTypes[0]
            setValue('leaveTypeId', annual.id, { shouldValidate: true })
        }
    }, [offeredLeaveTypes, leaveTypeId, setValue])

    const selectedType = activeLeaveTypes.find((lt) => lt.id === leaveTypeId)
    const selectedAffectsBalance = selectedType?.affectsBalance ?? true

    /* Paternity leave, in practice: the request is measured against one child's own
       entitlement, so the server refuses it outright without a child. */
    const requiresChild = perChildLeaveTypeIds.includes(leaveTypeId)

    /* Nothing resets childId or childPickerBlocked when the type is switched away,
       deliberately: both are read only behind `requiresChild` — the payload sends a
       child solely for a per-child type, and `canSubmit` consults the blocked flag
       only for one — so a value left over from a previous type cannot escape. The
       picker re-reports its own blocked state when it remounts. An effect clearing
       them would be a setState-in-effect for no gain. */

    const workingDays = workingDaysBetween(startDate, endDate, holidaySet)
    const daysDeducted = chargeableDays(workingDays, duration)

    /* The pooled balance per leave year the request touches, as the server checks
       it (`lib/leave-year-balance.ts`). A request in next year — bookable from the
       end of November — is measured against next year's allowance, not what is
       left of this one; one across the year end is split. The summary quotes the
       year it fits worst in. This year's allowance is the server's figure
       (pro-rated for a first year, plus last year's carried days); next year's is
       the server's too — its allowance plus what this year's approved leave leaves
       to carry. It does not take off the carry this request's own days in this
       year would cost, so a request across the year end can read a little roomier
       than the server finds it: a mirror may under-refuse, never over-refuse. A
       year beyond (or an older API) falls back to the stored allowance, pro-rated
       only when the employee's start date falls in that year. */
    const leaveYearStartMonth = settings?.leaveYearStartMonth ?? 1
    const thisLeaveYearKey = leaveYearKeyOf(isoDate(new Date()), leaveYearStartMonth)
    const balanceTypeProRates = activeLeaveTypes.some((lt) => lt.affectsBalance && lt.proRateFirstYear)
    const pooledApproved = useMemo(() => {
        const affectsBalance = new Set(activeLeaveTypes.filter((lt) => lt.affectsBalance).map((lt) => lt.id))
        return allLeaves.filter((l) => l.employeeId === user.id && l.status === 'Approved'
            && (l.leaveTypeId == null || affectsBalance.has(l.leaveTypeId)))
    }, [allLeaves, user.id, activeLeaveTypes])
    const yearBalances = selectedAffectsBalance
        ? pooledBalancesByLeaveYear({
            startDate,
            endDate,
            halfDay: isHalfDay(duration),
            leaveYearStartMonth,
            holidays: holidaySet,
            approved: pooledApproved,
            entitlementFor: (key) => {
                if (key === thisLeaveYearKey) return entitlement
                if (key === thisLeaveYearKey + 1 && myProfile?.nextYearEntitlement != null) return myProfile.nextYearEntitlement
                const full = myProfile?.annualLeaveEntitlement ?? entitlement
                return balanceTypeProRates
                    ? proRateFirstYearAllowance(full, myProfile?.employmentStartDate, leaveYearStartMonth,
                        new Date(`${leaveYearBoundsOf(key, leaveYearStartMonth).start}T00:00:00`))
                    : full
            },
        })
        : []
    const quotedYear = tightestLeaveYear(yearBalances)
    /* A year other than this one is named in the summary, so "Balance after" is
       not read as this year's figure. */
    const quotedYearLabel = quotedYear && quotedYear.yearKey !== thisLeaveYearKey
        ? (leaveYearStartMonth === 1 ? `${quotedYear.yearKey}` : `${quotedYear.yearKey}/${`${quotedYear.yearKey + 1}`.slice(2)}`)
        : null

    // Nothing picked yet: this year's figures, as before.
    const quotedEntitlement = quotedYear?.entitlement ?? entitlement
    const quotedUsed = quotedYear?.used ?? usedDays
    const quotedRequested = quotedYear?.requested ?? (selectedAffectsBalance ? daysDeducted : 0)
    const currentBalance = Math.max(0, quotedEntitlement - quotedUsed)
    const balanceAfter = selectedAffectsBalance ? quotedEntitlement - quotedUsed - quotedRequested : currentBalance
    const balancePct = quotedEntitlement > 0 ? Math.min(100, ((quotedUsed + quotedRequested) / quotedEntitlement) * 100) : 0

    /* The third ledger the summary can quote: a non-balance type's own allowance
       (sick leave's 10 days, Military Leave's 2). It is `tracked` only when the
       type sets one; a type with a 0 allowance has nothing to count down and the
       panel says so rather than falling through to the annual pool. The server
       never enforces this allowance — see "Only the balance type's pro-rating is
       enforced" in CLAUDE.md — so exceeding it is a warning below, never a disabled
       submit: the request is one the API will accept, and blocking it here would
       refuse what the server allows. A mirror may under-refuse; it must never
       over-refuse. */
    const selectedRow = rowByTypeId.get(leaveTypeId)
    const ownAllowance = !selectedAffectsBalance && !requiresChild && selectedRow?.tracked ? selectedRow : undefined
    const ownBalanceAfter = ownAllowance ? ownAllowance.remaining - daysDeducted : null
    const ownPct = ownAllowance && ownAllowance.total > 0
        ? Math.min(100, ((ownAllowance.used + daysDeducted) / ownAllowance.total) * 100)
        : null
    const isOverOwnAllowance = ownBalanceAfter !== null && ownBalanceAfter < 0
    const notice = daysNotice(startDate)

    /* The type's own two limits, replacing a pair of guesses. "Short notice" used
       to mean "fewer than seven days" for every type alike, advisory and hardcoded,
       while `maxConsecutiveDays` was not consulted at all — so a type asking for 30
       days notice said nothing, and a request twice as long as its type allows
       submitted happily. `leave-limits.ts` mirrors the server rules; these two
       block submit, and the advisory below survives for a request that clears the
       limit but is still soon. */
    const earliestStart = earliestStartDate(selectedType)
    const noticeBreach = noticeError(selectedType, startDate)
    const lengthBreach = maxConsecutiveError(selectedType, workingDays)
    // "Block leave spanning into next year" — an Organization setting, not the type's.
    const yearLastDay = leaveYearLastDay(settings)
    const yearBreach = leaveYearBoundaryError(settings, endDate)
    const isShortNotice = !noticeBreach && !!startDate && notice >= 0 && notice < 7
    const isInsufficient = selectedAffectsBalance && balanceAfter < 0

    /* The second ledger. Everything above describes the pooled balance, and
       `isInsufficient` is gated on `affectsBalance` — false for a per-child type,
       which is budgeted per child rather than out of the pool. So without this the
       page had no quantity check at all for paternity leave: a request for more
       days than the child had left passed submit, and the summary called it "all
       clear — plenty of balance", describing a ledger the request never touched.

       Neither cap alone is the answer: a request can clear the lifetime remainder
       and still bust the yearly one. The tighter of the two is what the server
       enforces (`PerChildLeaveBalanceCalculator`), so it is what gets quoted —
       the same figure `ChildLeavePicker` puts in its caption. */
    /* Guarded on `requiresChild` rather than on `childId` alone: nothing clears the
       chosen child when the type is switched away, so a leftover id would otherwise
       label the summary with a child the request has nothing to do with. */
    const childEntitlements = entitlementsByTypeId.get(leaveTypeId)
    const selectedChild = requiresChild
        ? childEntitlements?.children.find((child) => child.childId === childId)
        : undefined
    const perChildRemaining = selectedChild
        ? Math.min(selectedChild.remainingDays, selectedChild.thisYearRemainingDays)
        : null
    const isOverPerChildCap = perChildRemaining !== null && workingDays > perChildRemaining

    /* What the summary's balance row quotes for a per-child request: the ledger
       totalled over every *eligible* child, which is what the employee has to
       spend on this type. Deliberately not the selected child's own figures — the
       total does not change depending on which child is highlighted, and it has
       something true to say before one is picked at all, where the row used to
       fall through to the annual pool ("23 / 23" beside a request drawing on none
       of it). Which child a given request is charged to is the over-cap warning's
       business, not this row's.

       An ineligible child contributes nothing: the server already forces their
       remaining figures to 0, and they are left out of the total as well. */
    const eligibleChildren = requiresChild
        ? (childEntitlements?.children ?? []).filter((child) => child.isEligible)
        : []
    const perChildTotalDays = eligibleChildren.reduce((sum, child) => sum + child.totalDays, 0)
    const perChildRemainingAll = eligibleChildren.reduce((sum, child) => sum + child.remainingDays, 0)
    const perChildBalanceAfter = requiresChild
        ? `${Math.max(0, perChildRemainingAll - workingDays)} / ${perChildTotalDays}`
        : null
    const perChildPct = requiresChild
        ? (perChildTotalDays > 0
            ? Math.min(100, ((perChildTotalDays - perChildRemainingAll + workingDays) / perChildTotalDays) * 100)
            : 0)
        : null

    // Conflicts: teammates in same department with overlapping approved/pending leave
    const conflictNames = useMemo(() => {
        if (!startDate || !endDate || !user.departmentId) return []
        const teammates = profiles.filter(
            (p) => p.departmentId === user.departmentId && p.userId !== user.id
        )
        const teammateIds = new Set(teammates.map((p) => p.userId))
        const overlapping = allLeaves.filter(
            (l) =>
                teammateIds.has(l.employeeId) &&
                (l.status === 'Approved' || isOpenStatus(l.status)) &&
                l.startDate <= endDate &&
                l.endDate >= startDate
        )
        const names = new Set<string>()
        overlapping.forEach((l) => names.add(l.employeeName))
        return Array.from(names)
    }, [allLeaves, profiles, user.departmentId, user.id, startDate, endDate])

    // Map: iso → array of teammate names on leave that day
    const teammateLeaveByDay = useMemo(() => {
        if (!user.departmentId) return new Map<string, string[]>()
        const map = new Map<string, string[]>()
        const teammates = profiles.filter(
            (p) => p.departmentId === user.departmentId && p.userId !== user.id
        )
        const teammateIds = new Set(teammates.map((p) => p.userId))
        allLeaves
            .filter((l) => teammateIds.has(l.employeeId) && (l.status === 'Approved' || isOpenStatus(l.status)))
            .forEach((l) => {
                const s = new Date(l.startDate)
                const e = new Date(l.endDate)
                for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
                    const iso = isoDate(d)
                    const list = map.get(iso) ?? []
                    list.push(l.employeeName)
                    map.set(iso, list)
                }
            })
        return map
    }, [allLeaves, profiles, user.departmentId, user.id])

    /* The employee's own open or approved leave, by day. The server refuses a
       request overlapping any of these (CreateAnnualLeaveRequestValidator), but
       the calendar used to mark teammates only — so a day already approved could
       be picked again, the summary charged it a second time, and Submit stayed
       enabled for a request certain to be refused. Dates are calendar dates, so
       compared on their first ten characters. */
    const myBookedLeaves = useMemo(
        () => allLeaves.filter((l) =>
            l.employeeId === user.id && (l.status === 'Approved' || isOpenStatus(l.status))),
        [allLeaves, user.id],
    )
    const myLeaveByDay = useMemo(() => {
        const map = new Map<string, string>()
        for (const l of myBookedLeaves) {
            const s = new Date(`${l.startDate.slice(0, 10)}T00:00:00`)
            const e = new Date(`${l.endDate.slice(0, 10)}T00:00:00`)
            for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
                map.set(isoDate(d), l.status === 'Approved' ? 'approved' : 'pending')
            }
        }
        return map
    }, [myBookedLeaves])
    const ownOverlap = useMemo(() => {
        if (!startDate || !endDate) return undefined
        return myBookedLeaves.find((l) =>
            l.startDate.slice(0, 10) <= endDate && l.endDate.slice(0, 10) >= startDate)
    }, [myBookedLeaves, startDate, endDate])

    // Coverage candidates: department colleagues, minus yourself as a safety net
    // (the server already excludes the caller).
    const delegateCandidates = useMemo(
        () => teammates.filter((t) => t.userId !== user.id),
        [teammates, user.id]
    )

    // Anyone already off during the selected dates — nominating them is a poor choice.
    const awayUserIds = useMemo(() => {
        if (!startDate || !endDate) return new Set<string>()
        return new Set(
            allLeaves
                .filter(
                    (l) =>
                        (l.status === 'Approved' || isOpenStatus(l.status)) &&
                        l.startDate <= endDate &&
                        l.endDate >= startDate
                )
                .map((l) => l.employeeId)
        )
    }, [allLeaves, startDate, endDate])

    const visibleDelegates = useMemo(() => {
        const term = delegateSearch.trim().toLowerCase()
        if (!term) return delegateCandidates
        return delegateCandidates.filter(
            (t) =>
                t.displayName.toLowerCase().includes(term) ||
                (t.jobTitle ?? '').toLowerCase().includes(term)
        )
    }, [delegateCandidates, delegateSearch])

    const selectedDelegate = delegateId
        ? delegateCandidates.find((t) => t.userId === delegateId) ?? null
        : null
    const delegateIsAway = !!selectedDelegate && awayUserIds.has(selectedDelegate.userId)
    // Cover the rule insists on and nobody has been nominated for. On the id, not
    // the resolved teammate, so a slow teammate list cannot read as "nobody".
    const coverageMissing = coverageRequired && !delegateId.trim()

    function chooseDelegate(userId: string) {
        setValue('delegateId', userId, { shouldDirty: true, shouldValidate: true })
        closeDelegatePicker()
    }

    function clearDelegate() {
        setValue('delegateId', '', { shouldDirty: true, shouldValidate: true })
    }

    function closeDelegatePicker() {
        setDelegatePickerOpen(false)
        setDelegateSearch('')
    }

    /* Only the wording of step 5's subtitle now. Whether a document is asked for
       at all is the leave type's AttachmentPolicy, which an admin sets on Leave
       Types — these two used to decide that as well, so a type set to "Attachment
       required" still read "(optional)" unless it happened to be called Sick Leave. */
    const typeNameLower = selectedType?.name.toLowerCase() ?? ''
    const isSickLeave = typeNameLower.includes('sick')
    const isBereavement = typeNameLower.includes('bereavement')

    const attachmentRule = attachmentRequirement(selectedType)
    // Nothing to apply for on this page carries evidence yet, so the policy alone
    // decides: "No attachment needed" takes step 5 off the form rather than
    // offering an upload under an "(optional)" label.
    const attachmentOffered = isAttachmentOffered(selectedType, false)
    const attachmentRecommended = attachmentRule === 'encouraged' && !attachment
    // Short a document the type insists on. Not a blocker on its own: the server
    // (AttachmentPolicyRule) gates *approval*, so a request that needs a manager's
    // approval may be filed now and have the document attached from My Leave —
    // call-up papers are dated the day of service. Submit is disabled only where
    // submitting would approve, i.e. a type that approves itself.
    const attachmentMissing = isAttachmentMissing(selectedType, !!attachment)
    const attachmentBlocking = isAttachmentBlockingSubmit(selectedType, !!attachment, autoApproves(selectedType))
    // A required document the employee is allowed to bring later.
    const attachmentDeferrable = attachmentRule === 'required' && !attachmentBlocking && attachmentMissing

    // Mirrors HalfDayRule.Check, which refuses a half day on a type that offers
    // none — so the buttons go rather than failing on the round trip.
    const halfDayOffered = isHalfDayOffered(selectedType)

    const canSubmit = !!startDate && !!endDate && leaveTypeId > 0 && !isInsufficient
        // A per-child type with no child, a picker that has nothing to offer, or
        // more days than the chosen child has left: all requests the server will
        // certainly refuse.
        && (!requiresChild || (!!childId && !childPickerBlocked))
        && !isOverPerChildCap
        && !attachmentBlocking
        // The leave type's own limits on when a request may start and how long it
        // may run. Both are refusals the server will certainly make.
        && !noticeBreach
        && !lengthBreach
        && !yearBreach
        // Cover the server will refuse the request without (CoverageRule).
        && !coverageMissing
        // Dates already booked — the server's overlap check.
        && !ownOverlap

    const uploadMutation = useMutation({
        mutationFn: (file: File) => uploadLeaveEvidence(file),
    })

    const uploadHandoverMutation = useMutation({
        mutationFn: (file: File) => uploadCoverageHandover(file),
    })

    const submitMutation = useMutation({
        mutationFn: async (values: ApplyLeaveFormValues) => {
            let evidenceUrl: string | undefined
            if (attachment) {
                const result = await uploadMutation.mutateAsync(attachment.file)
                evidenceUrl = result.evidenceUrl
            }
            const delegate = values.delegateId?.trim() || undefined
            /* Only with somebody to hand over to: the server drops both fields
               when no delegate is named, so there is no point uploading a file it
               will not keep. */
            let coverageAttachmentUrl: string | undefined
            if (delegate && handoverFile) {
                const result = await uploadHandoverMutation.mutateAsync(handoverFile.file)
                coverageAttachmentUrl = result.coverageAttachmentUrl
            }
            return createAnnualLeave({
                employeeId: user.id,
                leaveTypeId: values.leaveTypeId,
                startDate: values.startDate,
                endDate: values.endDate,
                duration: values.duration,
                reason: (values.reason ?? '').trim() || '—',
                evidenceUrl,
                delegateId: delegate,
                coverageNote: delegate ? (values.coverageNote ?? '').trim() || undefined : undefined,
                coverageAttachmentUrl,
                /* Only for a type whose entitlement is per child. The server clears
                   it for any other type regardless, so there is no point handing it
                   a stale id to discard — and without it, a paternity request is
                   refused with "Select the child this Paternity Leave is for." */
                childId: perChildLeaveTypeIds.includes(values.leaveTypeId) ? values.childId : undefined,
            })
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['annualLeaves'] })
            uiStore.navigateToMyLeave('requests')
        },
    })

    const onSubmit = handleSubmit((values) => {
        if (isInsufficient) return
        submitMutation.mutate(values)
    })

    const isPending = uploadMutation.isPending || uploadHandoverMutation.isPending || submitMutation.isPending
    const submitError = submitMutation.error ?? uploadMutation.error ?? uploadHandoverMutation.error

    // Revoke preview object URL on unmount / change
    useEffect(() => {
        return () => {
            if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
        }
    }, [attachment])
    useEffect(() => {
        return () => {
            if (handoverFile?.previewUrl) URL.revokeObjectURL(handoverFile.previewUrl)
        }
    }, [handoverFile])

    /* Switching to a type that asks for no document hides step 5, and a file left
       staged behind it would still upload on submit with nothing on screen saying
       so. Drop it with the section. */
    useEffect(() => {
        if (!attachmentOffered) removeAttachment()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attachmentOffered])

    /* The same trap one control over: switching to a type that offers no half days
       takes the toggle off screen, and a half day left selected behind it would
       post a duration the server refuses with nothing visible to explain why. */
    useEffect(() => {
        // Guarded on the type being resolved: until the type list lands every type
        // reads as "no half days", and an unguarded reset would fight a choice made
        // while a refetch was in flight.
        if (selectedType && !halfDayOffered) setValue('duration', 'Full', { shouldValidate: true })
    }, [selectedType, halfDayOffered, setValue])

    /* The size and type checks, shared by the evidence and the handover document —
       one file each, since the server stores a single path for either. */
    function stageFile(fileList: FileList | null): { error: string } | { staged: StagedFile } | null {
        if (!fileList || fileList.length === 0) return null
        const file = fileList[0]

        if (file.size > MAX_FILE_BYTES) {
            return { error: `"${file.name}" is over 10 MB.` }
        }
        const kind = classifyFile(file)
        const looksAllowed = ALLOWED_MIME.includes(file.type) || kind !== 'other'
        if (!looksAllowed) {
            return { error: `"${file.name}" isn't an allowed file type.` }
        }
        return {
            staged: {
                file,
                name: file.name,
                size: file.size,
                kind,
                previewUrl: kind === 'img' ? URL.createObjectURL(file) : null,
            },
        }
    }

    function acceptFiles(fileList: FileList | null) {
        const result = stageFile(fileList)
        if (!result) return
        setUploadError(null)
        if ('error' in result) {
            setUploadError(result.error)
            return
        }
        if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
        setAttachment(result.staged)
    }

    function removeAttachment() {
        if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
        setAttachment(null)
        setUploadError(null)
        if (fileInputRef.current) fileInputRef.current.value = ''
    }

    function acceptHandoverFiles(fileList: FileList | null) {
        const result = stageFile(fileList)
        if (!result) return
        setHandoverError(null)
        if ('error' in result) {
            setHandoverError(result.error)
            return
        }
        if (handoverFile?.previewUrl) URL.revokeObjectURL(handoverFile.previewUrl)
        setHandoverFile(result.staged)
    }

    function removeHandoverFile() {
        if (handoverFile?.previewUrl) URL.revokeObjectURL(handoverFile.previewUrl)
        setHandoverFile(null)
        setHandoverError(null)
        if (handoverInputRef.current) handoverInputRef.current.value = ''
    }

    function pickDate(iso: string) {
        const opts = { shouldValidate: true, shouldDirty: true } as const

        /* A half day covers exactly one date, so one click is the whole answer.
           Falling through to the range logic below is what made the feature look
           broken: the first click set the start and cleared the end, leaving the
           form on "End date —, Working days 0" with submit disabled, and the only
           way forward was to click the same cell a second time. */
        if (isHalfDay(duration)) {
            setValue('startDate', iso, opts)
            setValue('endDate', iso, opts)
            return
        }

        if (!startDate || (startDate && endDate)) {
            setValue('startDate', iso, opts)
            setValue('endDate', '', opts)
        } else if (iso < startDate) {
            setValue('startDate', iso, opts)
            setValue('endDate', '', opts)
        } else {
            setValue('endDate', iso, opts)
        }
    }

    /* Switching to a half day after a range has been picked. Without this the form
       would post a week calling itself a half day, which HalfDayRule refuses — and
       the summary panel would quote 0.5 days for it on the way. */
    function chooseDuration(next: LeaveDurationValue) {
        const opts = { shouldValidate: true, shouldDirty: true } as const
        setValue('duration', next, opts)

        const collapsed = collapseToHalfDay(startDate, endDate, next)
        if (collapsed.endDate !== endDate) setValue('endDate', collapsed.endDate, opts)
    }

    function navMonth(delta: number) {
        let m = calMonth + delta
        let y = calYear
        if (m < 0) { m = 11; y-- }
        else if (m > 11) { m = 0; y++ }
        setCalMonth(m)
        setCalYear(y)
    }

    // Build calendar cells
    const firstOfMonth = new Date(calYear, calMonth, 1)
    const startDow = firstOfMonth.getDay()
    const startOffset = startDow === 0 ? 6 : startDow - 1
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate()
    const todayIso = isoDate(new Date())

    const summaryBig = workingDays === 0 ? '—' : `${daysDeducted} ${daysDeducted === 1 ? 'day' : 'days'}`

    return (
        <Box
            component="form"
            onSubmit={onSubmit}
            noValidate
            sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: '1fr 340px' },
                gap: '18px',
                maxWidth: 1100,
            }}
        >
            {/* LEFT COLUMN */}
            <Box>
                {/* Step 1: Leave type */}
                <Box sx={sectionSx}>
                    <Box sx={sectionTitleSx}>
                        <Box component="span" sx={sectionNumSx}>1</Box>
                        What kind of leave?
                    </Box>
                    <Box sx={sectionSubSx}>Pick a type — your remaining balance is shown on each.</Box>
                    <Box sx={{
                        display: 'grid',
                        gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' },
                        gap: '10px',
                    }}>
                        {offeredLeaveTypes.map((lt) => (
                            <LeaveTypeCard
                                key={lt.id}
                                type={lt}
                                selected={lt.id === leaveTypeId}
                                row={rowByTypeId.get(lt.id)}
                                onSelect={() => setValue('leaveTypeId', lt.id, { shouldValidate: true, shouldDirty: true })}
                            />
                        ))}
                    </Box>
                    {errors.leaveTypeId && (
                        <FieldError id="leaveTypeId-error">{errors.leaveTypeId.message}</FieldError>
                    )}

                    {/* Which child, for a type whose entitlement is measured per
                        child. Sits with the type it belongs to: the field only
                        exists because of the choice made directly above it, and the
                        server refuses the request outright without it. */}
                    {requiresChild && (
                        <Box sx={{ mt: '14px' }}>
                            <Controller
                                name="childId"
                                control={control}
                                render={({ field, fieldState }) => (
                                    <ChildLeavePicker
                                        value={field.value ?? ''}
                                        onChange={field.onChange}
                                        // Always the signed-in user's own ledger: this
                                        // page only ever files a request for them.
                                        childEligibleUntilAge={selectedType?.childEligibleUntilAge ?? 0}
                                        leaveTypeId={selectedType?.perChildEntitlement ? selectedType.id : undefined}
                                        requestedDays={workingDays > 0 ? workingDays : null}
                                        error={fieldState.error?.message}
                                        onBlockedChange={setChildPickerBlocked}
                                    />
                                )}
                            />
                        </Box>
                    )}
                </Box>

                {/* Step 2: Dates */}
                <Box sx={sectionSx}>
                    <Box sx={sectionTitleSx}>
                        <Box component="span" sx={sectionNumSx}>2</Box>
                        When?
                    </Box>
                    <Box sx={sectionSubSx}>
                        Click a start date, then an end date. Weekends are excluded automatically.
                    </Box>

                    {/* Duration toggle. Absent entirely for a type the admin has
                        switched half days off for: a toggle offering one option is
                        noise, and offering all three was worse — it promised a
                        choice the server had no way to honour. */}
                    {halfDayOffered && (
                        <Box sx={{ display: 'flex', gap: '4px', p: '3px', bgcolor: 'action.hover', borderRadius: '8px', width: 'fit-content', mb: '14px' }}>
                            {(['Full', 'HalfDayMorning', 'HalfDayAfternoon'] as const).map((option) => (
                                <DurationButton
                                    key={option}
                                    active={duration === option}
                                    onClick={() => chooseDuration(option)}
                                >
                                    {durationLabel(option)}
                                </DurationButton>
                            ))}
                        </Box>
                    )}

                    {/* Mini calendar */}
                    <Box sx={{ bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider', borderRadius: '8px', p: '12px 14px' }}>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: '10px' }}>
                            <Box sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary' }}>
                                {MONTH_NAMES[calMonth]} {calYear}
                            </Box>
                            <Box sx={{ display: 'flex', gap: '4px' }}>
                                <CalNavBtn onClick={() => navMonth(-1)}>‹</CalNavBtn>
                                <CalNavBtn onClick={() => navMonth(1)}>›</CalNavBtn>
                            </Box>
                        </Box>
                        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '3px', mb: '4px' }}>
                            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                                <Box key={d} sx={{ textAlign: 'center', fontSize: 10, color: 'text.disabled', fontWeight: 600, textTransform: 'uppercase', py: '4px' }}>{d}</Box>
                            ))}
                        </Box>
                        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '3px' }}>
                            {Array.from({ length: startOffset }).map((_, i) => (
                                <Box key={`blank-${i}`} sx={calCellSx({ otherMonth: true })} />
                            ))}
                            {Array.from({ length: daysInMonth }).map((_, i) => {
                                const day = i + 1
                                const d = new Date(calYear, calMonth, day)
                                const iso = isoDate(d)
                                const dow = d.getDay()
                                const isWeekend = dow === 0 || dow === 6
                                const teammates = teammateLeaveByDay.get(iso)
                                const holidayName = holidayMap.get(iso)
                                const isHoliday = !!holidayName
                                const isToday = iso === todayIso
                                const isStart = iso === startDate
                                const isEnd = iso === endDate
                                const inRange = !!startDate && !!endDate && iso > startDate && iso < endDate
                                /* Inside the type's notice period. Dimming these
                                   rather than only refusing on submit means the
                                   limit reads as part of the calendar, the way
                                   weekends and public holidays already do.

                                   Gated on the type actually asking for notice: a
                                   type asking for none puts `earliestStart` at
                                   today, and dimming everything before that would
                                   quietly ban backdating — a separate rule nobody
                                   asked for, and not one the server enforces. */
                                const isTooSoon = (selectedType?.minNoticeDays ?? 0) > 0 && iso < earliestStart
                                // Past the last day of the leave year while that is blocked.
                                const isBeyondYear = !!yearLastDay && iso > yearLastDay
                                const ownLeave = myLeaveByDay.get(iso)
                                const clickable = !isWeekend && !isHoliday && !isTooSoon && !isBeyondYear && !ownLeave
                                const tooltip = ownLeave
                                    ? ownLeave === 'approved' ? 'You are already on approved leave' : 'You already have a pending request for this day'
                                    : isHoliday
                                    ? `🎉 ${holidayName}`
                                    : isTooSoon
                                        ? `${selectedType?.name ?? 'This leave type'} needs ${selectedType?.minNoticeDays ?? 0} days notice`
                                    : isBeyondYear
                                        ? 'Next leave year — leave cannot be requested into it yet'
                                        : teammates
                                            ? `${teammates.join(', ')} on leave`
                                            : ''
                                return (
                                    <Box
                                        key={iso}
                                        onClick={clickable ? () => pickDate(iso) : undefined}
                                        title={tooltip}
                                        data-own-leave={ownLeave}
                                        sx={calCellSx({
                                            ownLeave: !!ownLeave,
                                            weekend: isWeekend,
                                            holiday: isHoliday,
                                            tooSoon: isTooSoon || isBeyondYear,
                                            teammate: !!teammates,
                                            today: isToday,
                                            rangeStart: isStart,
                                            rangeEnd: isEnd,
                                            inRange,
                                        })}
                                    >
                                        {day}
                                    </Box>
                                )
                            })}
                        </Box>
                        <Box sx={{ display: 'flex', gap: '12px', mt: '12px', pt: '10px', borderTop: '1px solid', borderColor: 'divider', fontSize: 10, color: 'text.secondary', flexWrap: 'wrap' }}>
                            <Legend swatch={'primary.main'} label="Your selection" />
                            <Legend swatch="success.light" label="Already booked" />
                            <Legend swatch="warning.light" label="Public holiday" />
                            <Legend swatch="background.paper" borderBottom="warning.main" label="Teammate on leave" />
                            <Legend swatch="action.hover" label="Weekend" />
                        </Box>
                    </Box>
                    {(errors.startDate || errors.endDate) && (
                        <FieldError id="date-error">
                            {errors.endDate?.message ?? errors.startDate?.message}
                        </FieldError>
                    )}
                </Box>

                {/* Step 3: Coverage */}
                <Box sx={sectionSx}>
                    <Box sx={sectionTitleSx}>
                        <Box component="span" sx={sectionNumSx}>3</Box>
                        Coverage
                        {/* Mandatory for an Employee or a Manager — CoverageRule on
                            the server, `lib/coverage.ts` here. Red only while it is
                            still missing, the way step 5 treats a required document. */}
                        <Box
                            component="span"
                            sx={{
                                fontWeight: coverageMissing ? 600 : 400,
                                color: coverageMissing ? 'error.main' : 'text.disabled',
                                fontSize: 12,
                                ml: '6px',
                            }}
                        >
                            {coverageRequired ? '(required)' : '(optional)'}
                        </Box>
                    </Box>
                    <Box sx={sectionSubSx}>
                        Nominate a colleague to handle urgent matters while you're away. They'll be emailed once your leave is approved, with any handover note and document you add here.
                    </Box>
                    {selectedDelegate ? (
                        <Box
                            sx={{
                                display: 'flex', gap: '10px', alignItems: 'center', p: '10px 12px',
                                bgcolor: softBg('primary'), border: '1px solid', borderColor: 'primary.main', borderRadius: '8px',
                            }}
                        >
                            <DelegateAvatar name={selectedDelegate.displayName} />
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Box sx={{ fontSize: 12, fontWeight: 600, color: 'text.primary' }}>{selectedDelegate.displayName}</Box>
                                <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '1px' }}>
                                    {delegateSubtitle(selectedDelegate, user.departmentId)}
                                </Box>
                            </Box>
                            <Box component="button" type="button" onClick={() => setDelegatePickerOpen(true)} sx={inlineLinkSx}>Change</Box>
                            <Box component="button" type="button" onClick={clearDelegate} sx={inlineLinkSx}>Remove</Box>
                        </Box>
                    ) : (
                        <Box
                            component="button"
                            type="button"
                            onClick={() => setDelegatePickerOpen(true)}
                            sx={{
                                display: 'flex', gap: '10px', alignItems: 'center', p: '10px 12px', width: '100%',
                                bgcolor: 'action.hover', border: '1px dashed', borderColor: 'divider', borderRadius: '8px', cursor: 'pointer',
                                transition: 'all 0.15s', textAlign: 'left', fontFamily: 'inherit',
                                '&:hover': { bgcolor: softBg('primary'), borderColor: 'primary.main', borderStyle: 'solid' },
                            }}
                        >
                            <Box sx={{ width: 32, height: 32, borderRadius: '50%', bgcolor: 'divider', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: 'text.secondary' }}>+</Box>
                            <Box sx={{ flex: 1 }}>
                                <Box sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary' }}>Choose a delegate</Box>
                                <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '1px' }}>Click to pick a teammate</Box>
                            </Box>
                            <Box component="span" sx={{ color: 'text.disabled', fontSize: 14 }}>›</Box>
                        </Box>
                    )}
                    {delegateIsAway && (
                        <Box sx={{
                            mt: '10px', p: '8px 12px', bgcolor: softBg('warning'),
                            border: '1px solid', borderColor: 'warning.main', borderRadius: '6px',
                            fontSize: 11, color: 'warning.dark',
                            display: 'flex', alignItems: 'center', gap: '6px',
                        }}>
                            <Box component="span">⚠️</Box>
                            <Box component="span">
                                {selectedDelegate?.displayName} is also off during these dates — consider nominating someone else.
                            </Box>
                        </Box>
                    )}
                    {errors.delegateId && <FieldError id="delegate-error">{errors.delegateId.message}</FieldError>}

                    {/* The handover. Only once somebody is nominated: both are written
                        to the delegate, and the server drops them for a request that
                        names none. */}
                    {selectedDelegate && (
                        <Box sx={{ mt: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <Box>
                                <Box component="label" htmlFor="coverage-note" sx={{ display: 'block', fontSize: 12, fontWeight: 500, color: 'text.primary', mb: '4px' }}>
                                    Handover note
                                    <Box component="span" sx={{ fontWeight: 400, color: 'text.disabled', ml: '6px' }}>(optional)</Box>
                                </Box>
                                <Controller
                                    name="coverageNote"
                                    control={control}
                                    render={({ field }) => (
                                        <Box
                                            component="textarea"
                                            id="coverage-note"
                                            {...field}
                                            rows={3}
                                            maxLength={COVERAGE_NOTE_MAX_LENGTH}
                                            placeholder={`What should ${selectedDelegate.displayName.split(' ')[0]} keep an eye on? Open tasks, who to call, where things are.`}
                                            aria-describedby={errors.coverageNote ? 'coverage-note-error' : undefined}
                                            sx={{
                                                width: '100%', p: '10px 12px', fontSize: 13, lineHeight: 1.5, resize: 'vertical',
                                                bgcolor: 'background.paper', color: 'text.primary',
                                                border: '1px solid', borderColor: errors.coverageNote ? 'error.main' : 'divider', borderRadius: '8px', fontFamily: 'inherit',
                                                '&:focus': { outline: 'none', borderColor: 'primary.main' },
                                                '&::placeholder': { color: 'text.disabled' },
                                            }}
                                        />
                                    )}
                                />
                                <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: '4px', fontSize: 11, color: 'text.secondary' }}>
                                    <Box component="span">Sent to {selectedDelegate.displayName} only — not to your manager or the team.</Box>
                                    <Box component="span" sx={{ color: coverageNote.length > COVERAGE_NOTE_MAX_LENGTH ? 'error.main' : 'text.disabled' }}>
                                        {coverageNote.length}/{COVERAGE_NOTE_MAX_LENGTH}
                                    </Box>
                                </Box>
                                {errors.coverageNote && <FieldError id="coverage-note-error">{errors.coverageNote.message}</FieldError>}
                            </Box>

                            <Box>
                                <Box sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary', mb: '4px' }}>
                                    Handover document
                                    <Box component="span" sx={{ fontWeight: 400, color: 'text.disabled', ml: '6px' }}>(optional)</Box>
                                </Box>
                                <input
                                    ref={handoverInputRef}
                                    type="file"
                                    data-testid="handover-file-input"
                                    accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,application/pdf,image/*"
                                    style={{ display: 'none' }}
                                    onChange={(e) => acceptHandoverFiles(e.target.files)}
                                />
                                {handoverFile ? (
                                    <Box sx={{
                                        display: 'flex', alignItems: 'center', gap: '10px',
                                        p: '8px 12px', bgcolor: 'background.paper',
                                        border: '1px solid', borderColor: 'divider', borderRadius: '8px',
                                    }}>
                                        <Box sx={fileIconSx(handoverFile.kind)}>
                                            {handoverFile.kind === 'pdf' ? '📄' : handoverFile.kind === 'doc' ? '📝' : handoverFile.kind === 'img' ? '🖼️' : '📎'}
                                        </Box>
                                        <Box sx={{ flex: 1, minWidth: 0 }}>
                                            <Box sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {handoverFile.name}
                                            </Box>
                                            <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '2px' }}>
                                                {formatBytes(handoverFile.size)} · attached to the email {selectedDelegate.displayName} gets
                                            </Box>
                                        </Box>
                                        <Box component="button" type="button" onClick={removeHandoverFile} disabled={isPending} sx={inlineLinkSx}>Remove</Box>
                                    </Box>
                                ) : (
                                    <Box
                                        component="button"
                                        type="button"
                                        onClick={() => handoverInputRef.current?.click()}
                                        sx={{
                                            display: 'flex', gap: '10px', alignItems: 'center', p: '8px 12px', width: '100%',
                                            bgcolor: 'action.hover', border: '1px dashed', borderColor: 'divider', borderRadius: '8px', cursor: 'pointer',
                                            transition: 'all 0.15s', textAlign: 'left', fontFamily: 'inherit',
                                            '&:hover': { bgcolor: softBg('primary'), borderColor: 'primary.main', borderStyle: 'solid' },
                                        }}
                                    >
                                        <Box component="span" sx={{ fontSize: 16 }}>📎</Box>
                                        <Box sx={{ flex: 1 }}>
                                            <Box sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary' }}>Attach a handover document</Box>
                                            <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '1px' }}>PDF, Word, Excel, JPG, or PNG · up to 10 MB · emailed to {selectedDelegate.displayName}</Box>
                                        </Box>
                                    </Box>
                                )}
                                {handoverError && <FieldError id="handover-error">{handoverError}</FieldError>}
                            </Box>
                        </Box>
                    )}
                </Box>

                {/* Step 4: Reason */}
                <Box sx={sectionSx}>
                    <Box sx={sectionTitleSx}>
                        <Box component="span" sx={sectionNumSx}>4</Box>
                        Reason
                        <Box component="span" sx={{ fontWeight: 400, color: 'text.disabled', fontSize: 12, ml: '6px' }}>(optional)</Box>
                    </Box>
                    <Box sx={sectionSubSx}>A brief note helps your manager approve quickly. Sensitive info stays private.</Box>
                    <Box
                        component="textarea"
                        value={reason}
                        maxLength={500}
                        onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                            setValue('reason', e.target.value, { shouldDirty: true, shouldValidate: true })
                        }
                        placeholder="e.g. Family trip to Greece — booked months ago"
                        sx={{
                            width: '100%', minHeight: 80, p: '10px 12px', fontSize: 13,
                            border: '1px solid', borderColor: errors.reason ? 'error.main' : 'divider', borderRadius: '8px', fontFamily: 'inherit',
                            resize: 'vertical', outline: 'none',
                            bgcolor: 'background.paper', color: 'text.primary', lineHeight: 1.5,
                            '&::placeholder': { color: 'text.disabled' },
                            '&:focus': { borderColor: 'primary.main' },
                        }}
                    />
                    <Box sx={{ fontSize: 11, color: 'text.disabled', textAlign: 'right', mt: '4px' }}>{reason.length} / 500</Box>
                    {errors.reason && <FieldError id="reason-error">{errors.reason.message}</FieldError>}
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '6px', mt: '8px' }}>
                        <Box sx={{ fontSize: 11, color: 'text.disabled', alignSelf: 'center' }}>Quick:</Box>
                        {QUICK_REASONS.map((text, i) => (
                            <Box
                                key={text}
                                component="button"
                                type="button"
                                onClick={() => setValue('reason', text, { shouldDirty: true, shouldValidate: true })}
                                sx={{
                                    bgcolor: 'action.hover', border: '1px solid transparent', color: 'text.secondary',
                                    p: '5px 12px', borderRadius: '14px', fontSize: 11, cursor: 'pointer',
                                    fontFamily: 'inherit',
                                    '&:hover': { bgcolor: softBg('primary'), color: 'primary.main', borderColor: 'primary.main' },
                                }}
                            >
                                {QUICK_REASON_LABELS[i]}
                            </Box>
                        ))}
                    </Box>
                </Box>

                {/* Step 5: Supporting documents. Absent entirely for a type set to
                    "No attachment needed" — see isAttachmentOffered. */}
                {attachmentOffered && (
                    <Box sx={sectionSx}>
                        <Box sx={sectionTitleSx}>
                            <Box component="span" sx={sectionNumSx}>5</Box>
                            Supporting documents
                            <Box
                                component="span"
                                sx={{
                                    fontWeight: attachmentRule === 'required' ? 600 : 400,
                                    color: attachmentRule === 'required'
                                        ? 'error.main'
                                        : attachmentRule === 'encouraged' ? 'warning.dark' : 'text.disabled',
                                    fontSize: 12,
                                    ml: '6px',
                                }}
                            >
                                {attachmentRule === 'required'
                                    ? (autoApproves(selectedType) ? '(required)' : '(required before approval)')
                                    : attachmentRule === 'encouraged' ? '(recommended)' : '(optional)'}
                            </Box>
                        </Box>
                        {/* The policy decides whether it is asked for; the type's name
                            still decides how to describe it, since "a doctor's note" is
                            better guidance than "a supporting document" when we can tell. */}
                        <Box sx={sectionSubSx}>
                            {isSickLeave
                                ? "Doctor's note, prescription, or appointment confirmation. Attach a PDF or photo — only your manager and HR can see it."
                                : isBereavement
                                    ? 'A death certificate or funeral notice helps approvals go through faster.'
                                    : attachmentRule === 'required'
                                        ? `${selectedType?.name ?? 'This leave type'} cannot be approved without a supporting document — only your manager and HR can see it.`
                                        : 'Anything that helps your manager approve: itinerary, booking confirmation, appointment letter.'}
                        </Box>
                        {/* The document may not exist yet — call-up papers are dated
                            the day of service — so say plainly that filing can go
                            ahead and where the document is added afterwards. */}
                        {attachmentDeferrable && (
                            <Box sx={{ ...sectionSubSx, color: 'warning.dark', mt: '-6px' }}>
                                Don't have it yet? Submit now and attach it later from My Leave — your manager can approve once it is there.
                            </Box>
                        )}

                        <input
                            ref={fileInputRef}
                            type="file"
                            data-testid="evidence-file-input"
                            accept=".pdf,.jpg,.jpeg,.png,.heic,.webp,.doc,.docx,application/pdf,image/*"
                            style={{ display: 'none' }}
                            onChange={(e) => acceptFiles(e.target.files)}
                        />

                        {!attachment && (
                            <Box
                                onClick={() => fileInputRef.current?.click()}
                                onDragOver={(e) => { e.preventDefault(); setIsDragOver(true) }}
                                onDragLeave={() => setIsDragOver(false)}
                                onDrop={(e) => {
                                    e.preventDefault()
                                    setIsDragOver(false)
                                    acceptFiles(e.dataTransfer.files)
                                }}
                                sx={{
                                    border: '2px dashed',
                                    borderColor: isDragOver
                                        ? 'primary.main'
                                        : attachmentBlocking
                                            ? 'error.main'
                                            : attachmentDeferrable || attachmentRecommended
                                                ? 'warning.main'
                                                : 'divider',
                                    bgcolor: isDragOver
                                        ? softBg('primary')
                                        : attachmentBlocking
                                            ? softBg('error')
                                            : attachmentDeferrable || attachmentRecommended
                                                ? softBg('warning')
                                                : 'action.hover',
                                    borderRadius: '10px',
                                    p: '20px 16px',
                                    textAlign: 'center',
                                    cursor: 'pointer',
                                    transition: 'all 0.15s',
                                    '&:hover': { borderColor: 'primary.main', bgcolor: softBg('primary') },
                                }}
                            >
                                <Box sx={{ fontSize: 28, mb: '8px' }}>📎</Box>
                                <Box sx={{ fontSize: 13, fontWeight: 500, color: 'text.primary', mb: '4px' }}>
                                    Drop a file here or{' '}
                                    <Box component="span" sx={{ color: 'primary.main', textDecoration: 'underline' }}>browse your device</Box>
                                </Box>
                                <Box sx={{ fontSize: 11, color: 'text.secondary' }}>
                                    PDF, JPG, PNG, HEIC, or Word · up to 10 MB
                                </Box>
                            </Box>
                        )}

                        {attachment && (
                            <Box sx={{ display: 'flex', flexDirection: 'column', gap: '8px', mt: '10px' }}>
                                <Box sx={{
                                    display: 'flex', alignItems: 'center', gap: '10px',
                                    p: '10px 12px', bgcolor: 'background.paper',
                                    border: '1px solid', borderColor: 'divider', borderRadius: '8px',
                                }}>
                                    {attachment.kind === 'img' && attachment.previewUrl ? (
                                        <Box
                                            component="img"
                                            src={attachment.previewUrl}
                                            alt=""
                                            sx={{
                                                width: 36, height: 36, borderRadius: '6px',
                                                objectFit: 'cover', flexShrink: 0,
                                                border: '1px solid', borderColor: 'divider',
                                            }}
                                        />
                                    ) : (
                                        <Box sx={fileIconSx(attachment.kind)}>
                                            {attachment.kind === 'pdf' ? '📄'
                                                : attachment.kind === 'doc' ? '📝'
                                                    : attachment.kind === 'img' ? '🖼️'
                                                        : '📎'}
                                        </Box>
                                    )}
                                    <Box sx={{ flex: 1, minWidth: 0 }}>
                                        <Box sx={{
                                            fontSize: 12, fontWeight: 500, color: 'text.primary',
                                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                                        }}>
                                            {attachment.name}
                                        </Box>
                                        <Box sx={{
                                            fontSize: 11, color: 'text.secondary', mt: '2px',
                                            display: 'flex', alignItems: 'center', gap: '8px',
                                        }}>
                                            <Box component="span">{formatBytes(attachment.size)}</Box>
                                            <Box component="span">·</Box>
                                            <Box component="span" sx={{ color: 'success.main', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                ✓ Ready to send
                                            </Box>
                                        </Box>
                                    </Box>
                                    <Box
                                        component="button"
                                        type="button"
                                        onClick={removeAttachment}
                                        disabled={isPending}
                                        title="Remove"
                                        sx={{
                                            bgcolor: 'transparent', border: 'none', color: 'text.disabled',
                                            cursor: 'pointer', fontSize: 14, p: '4px 8px',
                                            borderRadius: '4px', fontFamily: 'inherit',
                                            '&:hover': { bgcolor: softBg('error'), color: 'error.dark' },
                                            '&:disabled': { opacity: 0.5, cursor: 'not-allowed' },
                                        }}
                                    >
                                        ✕
                                    </Box>
                                </Box>
                            </Box>
                        )}

                        {uploadError && (
                            <Box sx={{
                                mt: '10px', p: '8px 12px', bgcolor: softBg('error'),
                                border: '1px solid', borderColor: 'error.main', borderRadius: '6px',
                                fontSize: 11, color: 'error.dark',
                            }}>
                                {uploadError}
                            </Box>
                        )}

                        {attachmentBlocking && (
                            <Box sx={{
                                mt: '10px', p: '8px 12px', bgcolor: softBg('error'),
                                border: '1px solid', borderColor: 'error.main', borderRadius: '6px',
                                fontSize: 11, color: 'error.dark',
                                display: 'flex', alignItems: 'center', gap: '6px',
                            }}>
                                <Box component="span">📎</Box>
                                <Box component="span">
                                    {selectedType?.name} requires a supporting document before it can be submitted.
                                </Box>
                            </Box>
                        )}

                        {attachmentRecommended && (
                            <Box sx={{
                                mt: '10px', p: '8px 12px', bgcolor: softBg('warning'),
                                border: '1px solid', borderColor: 'warning.main', borderRadius: '6px',
                                fontSize: 11, color: 'warning.dark',
                                display: 'flex', alignItems: 'center', gap: '6px',
                            }}>
                                <Box component="span">💡</Box>
                                <Box component="span">
                                    {/* Kept specific where the name lets us be. */}
                                    {isSickLeave
                                        ? "Tip: Sick leave is much faster to approve with a doctor's note attached."
                                        : `Tip: ${selectedType?.name} is much faster to approve with a document attached.`}
                                </Box>
                            </Box>
                        )}
                    </Box>
                )}
            </Box>

            {/* RIGHT COLUMN — sticky summary */}
            <Box>
                <Box sx={{
                    position: 'sticky', top: 18, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider',
                    borderRadius: '12px', overflow: 'hidden', height: 'fit-content',
                }}>
                    <Box sx={(theme) => ({
                        p: '16px 18px',
                        background: theme.palette.mode === 'dark'
                            ? 'linear-gradient(135deg, #1e3a8a 0%, #0f172a 100%)'
                            : 'linear-gradient(135deg, #4F8EF7 0%, #3A7AE4 100%)',
                        color: '#fff',
                    })}>
                        <Box sx={{ fontSize: 11, opacity: 0.9, mb: '4px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            {selectedType ? <>{iconForLeaveType(selectedType.name, selectedType.icon)} {selectedType.name}</> : '—'}
                        </Box>
                        <Box sx={{ fontSize: 32, fontWeight: 700, lineHeight: 1 }}>{summaryBig}</Box>
                        <Box sx={{ fontSize: 12, opacity: 0.9, mt: '6px' }}>
                            {workingDays === 0
                                ? 'Pick your dates to see deduction'
                                : selectedAffectsBalance
                                    ? 'will be deducted from your balance'
                                    : ownAllowance
                                        ? `will be deducted from your ${selectedType?.name ?? ''} allowance`
                                        : selectedType && !selectedType.paid
                                            ? 'unpaid — not deducted from any balance'
                                            : 'not deducted from any balance'}
                        </Box>
                    </Box>

                    <Box sx={{ p: '16px 18px' }}>
                        <SummaryRow l="Start date" r={formatDate(startDate)} />
                        <SummaryRow l="End date" r={formatDate(endDate)} />
                        <SummaryRow l="Working days" r={String(workingDays)} />
                        <SummaryRow l="Back at work" r={endDate ? nextWorkingDay(endDate, holidaySet) : '—'} />
                        <SummaryRow l="Days deducted" r={selectedAffectsBalance || ownAllowance ? String(daysDeducted) : '0 (not deducted)'} />
                        <SummaryRow
                            l="Coverage"
                            r={selectedDelegate ? selectedDelegate.displayName : coverageMissing ? 'Required' : 'None'}
                            muted={!selectedDelegate && !coverageMissing}
                            tone={coverageMissing ? 'error' : undefined}
                        />
                        {selectedDelegate && (handoverFile || coverageNote.trim()) && (
                            <SummaryRow
                                l="Handover"
                                r={[coverageNote.trim() ? 'Note' : null, handoverFile ? '📎 1 file' : null].filter(Boolean).join(' · ')}
                            />
                        )}
                        {/* Nothing to summarise when the type asks for no document
                            and step 5 is not on the form. */}
                        {attachmentOffered && (
                            <SummaryRow
                                l="Attachments"
                                r={attachment ? `📎 1 file` : attachmentBlocking ? 'Required' : attachmentDeferrable ? 'Add before approval' : 'None'}
                                muted={!attachment && !attachmentMissing}
                                tone={attachmentBlocking ? 'error' : attachmentDeferrable ? 'warning' : undefined}
                            />
                        )}
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', py: '8px', fontSize: 12, mt: '6px', pt: '12px', borderTop: '2px solid', borderTopColor: 'divider' }}>
                            <Box sx={{ fontWeight: 600, color: 'text.primary' }}>
                                {/* Not named after the selected child: the figure covers
                                    every eligible child, picked or not. */}
                                {requiresChild ? 'Balance after (all children)' : quotedYearLabel ? `Balance after (${quotedYearLabel})` : 'Balance after'}
                            </Box>
                            <Box sx={{
                                fontWeight: 600,
                                color: isInsufficient || isOverPerChildCap
                                    ? 'error.main'
                                    : isOverOwnAllowance || (balanceAfter <= 3 && selectedAffectsBalance) ? 'warning.main'
                                        : !selectedAffectsBalance && !requiresChild && !ownAllowance ? 'text.disabled'
                                            : 'text.primary',
                            }}>
                                {/* Each type against the ledger it draws on. A type with no
                                    allowance of its own has nothing to quote, and the
                                    annual pool is not a stand-in for it. */}
                                {perChildBalanceAfter ?? (selectedAffectsBalance
                                    ? `${balanceAfter} / ${quotedEntitlement}`
                                    : ownAllowance
                                        ? `${Math.max(0, ownBalanceAfter ?? 0)} / ${ownAllowance.total}`
                                        : 'No allowance to track')}
                            </Box>
                        </Box>
                        {(selectedAffectsBalance || requiresChild || ownAllowance) && (
                            <Box sx={{ height: 6, bgcolor: 'divider', borderRadius: '3px', overflow: 'hidden', mt: '6px' }}>
                                <Box sx={{
                                    height: '100%', borderRadius: '3px',
                                    width: `${perChildPct ?? ownPct ?? balancePct}%`,
                                    bgcolor: (perChildPct ?? ownPct ?? balancePct) >= 100
                                        ? 'error.main'
                                        : (perChildPct ?? ownPct ?? balancePct) >= 80 ? 'warning.main' : 'success.main',
                                }} />
                            </Box>
                        )}
                    </Box>

                    {isInsufficient && (
                        <Warning tone="error">
                            <strong>Not enough balance.</strong>{' '}
                            You'd be {Math.abs(balanceAfter)} day{Math.abs(balanceAfter) === 1 ? '' : 's'} over{quotedYearLabel ? ` for ${quotedYearLabel}` : ''}. Consider unpaid leave or a shorter request.
                        </Warning>
                    )}
                    {isOverPerChildCap && selectedChild && (
                        <Warning tone="error">
                            <strong>Not enough {selectedType?.name} left.</strong>{' '}
                            {selectedChild.name} has {perChildRemaining} day{perChildRemaining === 1 ? '' : 's'} left;
                            {' '}this request is {workingDays} business day{workingDays === 1 ? '' : 's'}.
                            Shorten it, or pick another child.
                        </Warning>
                    )}
                    {isOverOwnAllowance && ownAllowance && (
                        <Warning tone="warn">
                            <strong>Over your {selectedType?.name} allowance.</strong>{' '}
                            You have {ownAllowance.remaining} day{ownAllowance.remaining === 1 ? '' : 's'} of {ownAllowance.total} left this year
                            {' '}and this request is {daysDeducted}. You can still file it; your manager decides.
                        </Warning>
                    )}
                    {!isInsufficient && selectedAffectsBalance && balanceAfter <= 3 && workingDays > 0 && (
                        <Warning tone="warn">
                            <strong>Low balance.</strong>{' '}
                            Only {balanceAfter} {selectedType?.name.toLowerCase()} day{balanceAfter === 1 ? '' : 's'} left after this request.
                        </Warning>
                    )}
                    {conflictNames.length > 0 && (
                        <Warning tone="warn">
                            <strong>{conflictNames.join(', ')}</strong>{' '}
                            {conflictNames.length === 1 ? 'is' : 'are'} also off during these dates. Coverage may be tight.
                        </Warning>
                    )}
                    {ownOverlap && (
                        <Warning tone="error">
                            <strong>Already booked.</strong>{' '}
                            You already have {ownOverlap.status === 'Approved' ? 'approved leave' : 'a pending request'} from{' '}
                            {formatDate(ownOverlap.startDate.slice(0, 10))} to {formatDate(ownOverlap.endDate.slice(0, 10))}. Pick other dates.
                        </Warning>
                    )}
                    {noticeBreach && (
                        <Warning tone="error">
                            <strong>Too soon.</strong> {noticeBreach}
                        </Warning>
                    )}
                    {lengthBreach && (
                        <Warning tone="error">
                            <strong>Too long.</strong> {lengthBreach}
                        </Warning>
                    )}
                    {yearBreach && (
                        <Warning tone="error">
                            <strong>Next leave year.</strong> {yearBreach}
                        </Warning>
                    )}
                    {isShortNotice && (
                        <Warning tone="info">
                            <strong>Short notice.</strong>{' '}
                            {notice === 0 ? 'Today' : notice === 1 ? 'Tomorrow' : `${notice} days from now`} — approval may take longer than usual.
                        </Warning>
                    )}
                    {workingDays > 0 && !ownOverlap && conflictNames.length === 0 && !isInsufficient && !isOverPerChildCap && !isShortNotice && !noticeBreach && !lengthBreach && !yearBreach && (
                        <Warning tone="good">All clear — no conflicts, good notice, plenty of balance.</Warning>
                    )}

                    {submitError && (
                        <Box sx={{ p: '10px 14px' }}>
                            <Alert severity="error" sx={{ borderRadius: '6px', fontSize: 12 }}>
                                {getApiErrorMessage(submitError, 'Failed to submit leave request. Please try again.')}
                            </Alert>
                        </Box>
                    )}

                    <Box sx={{ p: '14px 18px', bgcolor: 'action.hover', borderTop: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <Box
                            component="button"
                            type="submit"
                            disabled={!canSubmit || isPending}
                            sx={{
                                bgcolor: 'primary.main', color: '#fff', border: 'none', p: '11px',
                                borderRadius: '8px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
                                fontFamily: 'inherit', transition: 'background 0.15s',
                                display: 'inline-flex', justifyContent: 'center', alignItems: 'center', gap: '8px',
                                '&:hover:not(:disabled)': { bgcolor: 'primary.dark' },
                                '&:disabled': { opacity: 0.5, cursor: 'not-allowed' },
                            }}
                        >
                            {isPending && <CircularProgress size={14} sx={{ color: '#fff' }} />}
                            {uploadMutation.isPending
                                ? 'Uploading…'
                                : submitMutation.isPending
                                    ? 'Submitting…'
                                    : canSubmit
                                        ? '✓ Submit for approval'
                                        // "Pick dates" is the wrong instruction once
                                        // the dates are picked and it is the child
                                        // that is missing.
                                        // The leave type's own two limits, named
                                        // rather than answered with "Pick dates",
                                        // which the dates already are.
                                        : ownOverlap
                                            ? 'Pick dates you have not booked'
                                        : yearBreach
                                            ? 'End within the current leave year'
                                        : lengthBreach
                                            ? 'Shorten the request to continue'
                                        : noticeBreach
                                            ? 'Start later to continue'
                                        : isOverPerChildCap
                                            ? 'Shorten the request to continue'
                                        : requiresChild && !!startDate && !!endDate && !childId
                                            ? 'Select a child to continue'
                                        // Same shape as the child clause: only once
                                        // the dates are in is the missing document
                                        // the thing standing in the way.
                                        : attachmentBlocking && !!startDate && !!endDate
                                            ? 'Attach a document to continue'
                                        // Same shape again: the missing cover is
                                        // what stands in the way once the dates are in.
                                        : coverageMissing && !!startDate && !!endDate
                                            ? 'Choose a delegate to continue'
                                        : 'Pick dates to continue'}
                        </Box>
                        <Box
                            component="button"
                            type="button"
                            onClick={() => uiStore.navigateToMyLeave('requests')}
                            disabled={isPending}
                            sx={{
                                bgcolor: 'transparent', color: 'text.secondary', border: '1px solid', borderColor: 'divider',
                                p: '9px', borderRadius: '8px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
                                '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
                                '&:disabled': { opacity: 0.5, cursor: 'not-allowed' },
                            }}
                        >
                            Cancel
                        </Box>
                    </Box>
                </Box>
            </Box>

            {/* Delegate picker */}
            <AppDialog open={delegatePickerOpen} onClose={closeDelegatePicker} maxWidth="xs">
                <AppDialogTitle>Choose a delegate</AppDialogTitle>
                <AppDialogContent>
                    <Box
                        component="input"
                        autoFocus
                        value={delegateSearch}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDelegateSearch(e.target.value)}
                        placeholder="Search by name or job title"
                        sx={{
                            width: '100%', p: '9px 12px', fontSize: 13, fontFamily: 'inherit',
                            border: '1px solid', borderColor: 'divider', borderRadius: '8px',
                            bgcolor: 'background.paper', color: 'text.primary', outline: 'none',
                            '&::placeholder': { color: 'text.disabled' },
                            '&:focus': { borderColor: 'primary.main' },
                        }}
                    />
                    <Box sx={{ mt: '12px', maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {visibleDelegates.length === 0 ? (
                            <Box sx={{ fontSize: 12, color: 'text.secondary', p: '18px 12px', textAlign: 'center' }}>
                                {delegateCandidates.length === 0 && coverageRequired
                                    ? 'Nobody in your department is available to nominate. Coverage is required, so please ask your admin before filing this request.'
                                    : delegateCandidates.length === 0
                                    ? 'No colleagues available to nominate.'
                                    : 'No colleagues match your search.'}
                            </Box>
                        ) : (
                            visibleDelegates.map((candidate) => {
                                const isSelected = candidate.userId === delegateId
                                const isAway = awayUserIds.has(candidate.userId)
                                return (
                                    <Box
                                        key={candidate.userId}
                                        component="button"
                                        type="button"
                                        onClick={() => chooseDelegate(candidate.userId)}
                                        sx={{
                                            display: 'flex', alignItems: 'center', gap: '10px', p: '8px 10px', width: '100%',
                                            border: '1px solid', borderColor: isSelected ? 'primary.main' : 'divider',
                                            bgcolor: isSelected ? softBg('primary') : 'background.paper',
                                            borderRadius: '8px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                                            transition: 'all 0.15s',
                                            '&:hover': { borderColor: 'primary.main', bgcolor: softBg('primary') },
                                        }}
                                    >
                                        <DelegateAvatar name={candidate.displayName} />
                                        <Box sx={{ flex: 1, minWidth: 0 }}>
                                            <Box sx={{ fontSize: 12, fontWeight: 600, color: 'text.primary' }}>{candidate.displayName}</Box>
                                            <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '1px' }}>
                                                {delegateSubtitle(candidate, user.departmentId)}
                                            </Box>
                                        </Box>
                                        {isAway && (
                                            <Box sx={{
                                                fontSize: 10, px: '7px', py: '2px', borderRadius: '10px',
                                                bgcolor: softBg('warning'), color: 'warning.dark', whiteSpace: 'nowrap',
                                            }}>
                                                Away then
                                            </Box>
                                        )}
                                        {isSelected && <Box component="span" sx={{ color: 'primary.main', fontSize: 13 }}>✓</Box>}
                                    </Box>
                                )
                            })
                        )}
                    </Box>
                </AppDialogContent>
                <AppDialogActions>
                    {selectedDelegate && (
                        <Button
                            variant="outlined"
                            onClick={() => { clearDelegate(); closeDelegatePicker() }}
                            sx={cancelBtnSx}
                        >
                            Remove delegate
                        </Button>
                    )}
                    <Button variant="outlined" onClick={closeDelegatePicker} sx={cancelBtnSx}>Close</Button>
                </AppDialogActions>
            </AppDialog>
        </Box>
    )
}

/* ---------- subcomponents ---------- */

function LeaveTypeCard({
    type, selected, row, onSelect,
}: {
    type: LeaveType
    selected: boolean
    /** The type's own balance row, whichever ledger it draws on; undefined until the types settle. */
    row: LeaveBalanceRow | undefined
    onSelect: () => void
}) {
    // "Your remaining balance is shown on each" — every type with an allowance to
    // count down, not only the one deducted from the pool.
    const tracksBalance = !!row?.tracked && row.total > 0
    const remaining = row?.remaining ?? 0
    const total = row?.total ?? 0
    const pct = total > 0 ? Math.min(100, ((row?.used ?? 0) / total) * 100) : 0
    const low = pct >= 80

    return (
        <Box
            component="button"
            type="button"
            onClick={onSelect}
            sx={{
                border: '1.5px solid',
                borderColor: selected ? 'primary.main' : 'divider',
                borderRadius: '10px', p: '14px 12px', cursor: 'pointer',
                transition: 'all 0.15s', bgcolor: selected ? softBg('primary') : 'background.paper',
                textAlign: 'left', fontFamily: 'inherit',
                '&:hover': { borderColor: 'primary.main', transform: 'translateY(-1px)' },
            }}
        >
            <Box sx={{ fontSize: 22, lineHeight: 1, mb: '8px' }}>{iconForLeaveType(type.name, type.icon)}</Box>
            <Box sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary', mb: '4px' }}>{type.name}</Box>
            <Box sx={{ fontSize: 11, color: 'text.secondary', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                <Box component="span">{descForLeaveType(type.name)}</Box>
                {tracksBalance && (
                    <Box component="span">
                        <Box component="strong" sx={{ color: 'text.primary', fontWeight: 700 }}>{remaining}</Box>
                        /{total}
                    </Box>
                )}
            </Box>
            {tracksBalance && (
                <Box sx={{ height: 3, bgcolor: 'divider', borderRadius: '2px', mt: '6px', overflow: 'hidden' }}>
                    <Box sx={{
                        height: '100%',
                        bgcolor: selected ? 'primary.main' : low ? 'warning.main' : 'success.main',
                        width: `${pct}%`,
                    }} />
                </Box>
            )}
        </Box>
    )
}

function DurationButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
    return (
        <Box
            component="button"
            type="button"
            onClick={onClick}
            sx={{
                p: '6px 14px', border: 'none', bgcolor: active ? 'background.paper' : 'transparent',
                fontSize: 12, color: active ? 'text.primary' : 'text.secondary', cursor: 'pointer',
                borderRadius: '6px', fontFamily: 'inherit', fontWeight: 500,
                transition: 'all 0.15s',
            }}
        >
            {children}
        </Box>
    )
}

function CalNavBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
    return (
        <Box
            component="button"
            type="button"
            onClick={onClick}
            sx={{
                width: 26, height: 26, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper',
                borderRadius: '5px', cursor: 'pointer', fontSize: 12, color: 'text.secondary',
                '&:hover': { bgcolor: 'action.hover', color: 'text.primary' },
            }}
        >
            {children}
        </Box>
    )
}

function FieldError({ id, children }: { id?: string; children: React.ReactNode }) {
    return (
        <Box
            id={id}
            role="alert"
            sx={{
                mt: '10px', p: '8px 12px', bgcolor: softBg('error'),
                border: '1px solid', borderColor: 'error.main', borderRadius: '6px',
                fontSize: 11, color: 'error.dark',
                display: 'flex', alignItems: 'center', gap: '6px',
            }}
        >
            <Box component="span">⚠️</Box>
            <Box component="span">{children}</Box>
        </Box>
    )
}

function Legend({ swatch, borderBottom, label }: { swatch: string; borderBottom?: string; label: string }) {
    return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <Box sx={{
                width: 10, height: 10, borderRadius: '2px', bgcolor: swatch,
                boxShadow: borderBottom ? `inset 0 -2px 0 ${borderBottom}` : 'none',
                border: swatch === '#fff' ? `1px solid ${'divider'}` : 'none',
            }} />
            {label}
        </Box>
    )
}

function initials(name: string): string {
    const parts = name.trim().split(' ').filter(Boolean)
    if (parts.length === 0) return '?'
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function delegateSubtitle(teammate: Teammate, myDepartmentId?: number | null): string {
    const sameTeam = myDepartmentId != null && teammate.departmentId === myDepartmentId
    const title = teammate.jobTitle?.trim()
    if (title && sameTeam) return `${title} · Your team`
    if (title) return title
    return sameTeam ? 'Your team' : 'Colleague'
}

function DelegateAvatar({ name }: { name: string }) {
    return (
        <Box sx={{
            width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
            bgcolor: softBg('primary'), color: 'primary.main',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 11, fontWeight: 700,
        }}>
            {initials(name)}
        </Box>
    )
}

/** `tone` marks a value that is standing in the way, not merely absent. */
function SummaryRow({ l, r, muted, tone }: { l: string; r: string; muted?: boolean; tone?: 'error' | 'warning' }) {
    return (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', py: '8px', fontSize: 12, borderBottom: '1px solid', borderBottomColor: 'divider' }}>
            <Box sx={{ color: 'text.secondary' }}>{l}</Box>
            <Box sx={{
                fontWeight: muted ? 400 : 600,
                color: tone === 'error' ? 'error.main' : tone === 'warning' ? 'warning.dark' : muted ? 'text.disabled' : 'text.primary',
            }}>{r}</Box>
        </Box>
    )
}

function fileIconSx(kind: FileKind) {
    const palette =
        kind === 'pdf' ? { bg: softBg('error'), fg: 'error.dark' } :
        kind === 'img' ? { bg: softBg('info'), fg: 'info.dark' } :
        kind === 'doc' ? { bg: softBg('info'), fg: 'info.dark' } :
                         { bg: 'action.hover', fg: 'text.secondary' }
    return {
        width: 36, height: 36, borderRadius: '6px',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 14, flexShrink: 0,
        bgcolor: palette.bg, color: palette.fg,
    } as const
}

function Warning({ tone, children }: { tone: 'warn' | 'info' | 'good' | 'error'; children: React.ReactNode }) {
    const styles =
        tone === 'error' ? { bg: softBg('error'), fg: 'error.dark', border: 'error.main', icon: '⚠️' } :
        tone === 'warn'  ? { bg: softBg('warning'), fg: 'warning.dark', border: 'warning.main', icon: '⚠️' } :
        tone === 'info'  ? { bg: softBg('info'), fg: 'info.dark', border: 'info.main', icon: '⏰' } :
                           { bg: softBg('success'), fg: 'success.dark', border: 'success.main', icon: '✓' }
    return (
        <Box sx={{
            p: '10px 14px', fontSize: 12, display: 'flex', alignItems: 'flex-start', gap: '8px',
            bgcolor: styles.bg, color: styles.fg, borderTop: `1px solid ${styles.border}`,
        }}>
            <Box component="span">{styles.icon}</Box>
            <Box>{children}</Box>
        </Box>
    )
}

/* ---------- shared sx ---------- */

const sectionSx = {
    bgcolor: 'background.paper',
    border: '1px solid', borderColor: 'divider',
    borderRadius: '12px',
    p: '20px 22px',
    mb: '14px',
} as const

const sectionNumSx = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 22,
    height: 22,
    borderRadius: '50%',
    bgcolor: 'primary.main',
    color: '#fff',
    fontSize: 11,
    fontWeight: 700,
    mr: '8px',
} as const

const sectionTitleSx = {
    fontSize: 14,
    fontWeight: 600,
    color: 'text.primary',
    mb: '4px',
    display: 'flex',
    alignItems: 'center',
} as const

/** Text-only button used for the inline Change / Remove affordances. */
const inlineLinkSx = {
    bgcolor: 'transparent',
    border: 'none',
    p: '2px 4px',
    fontSize: 11,
    fontWeight: 600,
    fontFamily: 'inherit',
    color: 'primary.main',
    cursor: 'pointer',
    borderRadius: '4px',
    '&:hover': { textDecoration: 'underline' },
} as const

const sectionSubSx = {
    fontSize: 12,
    color: 'text.secondary',
    mb: '14px',
    pl: '30px',
} as const

function calCellSx({ weekend, holiday, teammate, today, rangeStart, rangeEnd, inRange, otherMonth, tooSoon, ownLeave }: {
    weekend?: boolean; holiday?: boolean; teammate?: boolean; today?: boolean
    rangeStart?: boolean; rangeEnd?: boolean; inRange?: boolean; otherMonth?: boolean
    /** Inside the leave type's notice period — see `earliestStartDate`. */
    tooSoon?: boolean
    /** The employee's own pending or approved leave — the server refuses an overlap. */
    ownLeave?: boolean
}) {
    const isEdge = rangeStart || rangeEnd
    let bg: SxColor | undefined
    let color: SxColor = 'text.primary'
    let borderRadius = '6px'
    if (otherMonth) color = 'divider'
    else if (weekend || tooSoon) color = 'text.disabled'
    if (holiday && !isEdge) {
        bg = softBg('warning')
        color = 'warning.dark'
    }
    if (isEdge) {
        bg = 'primary.main'
        color = '#fff'
        if (rangeStart && !rangeEnd) borderRadius = '6px 0 0 6px'
        if (rangeEnd && !rangeStart) borderRadius = '0 6px 6px 0'
    } else if (inRange) {
        bg = softBg('info')
        color = 'info.dark'
        borderRadius = '0'
    }
    if (ownLeave && !isEdge) {
        bg = softBg('success')
        color = 'success.dark'
    }

    const disabled = weekend || holiday || otherMonth || tooSoon || ownLeave
    return {
        aspectRatio: '1',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 12,
        color,
        cursor: disabled ? 'not-allowed' : 'pointer',
        borderRadius,
        position: 'relative',
        userSelect: 'none',
        bgcolor: bg,
        fontWeight: today || isEdge ? 700 : 400,
        boxShadow: teammate && !isEdge ? (theme: Theme) => `inset 0 -2px 0 ${theme.palette.warning.main}` : 'none',
        '&:hover': disabled ? {} : { bgcolor: isEdge ? 'primary.main' : inRange ? softBg('info') : softBg('primary') },
        '&::after': holiday && !isEdge ? {
            content: '""', position: 'absolute', top: 3, right: 3,
            width: 5, height: 5, borderRadius: '50%', bgcolor: 'warning.main',
        } : today ? {
            content: '""', position: 'absolute', bottom: 3, left: '50%',
            transform: 'translateX(-50%)', width: 4, height: 4, borderRadius: '50%',
            bgcolor: isEdge ? '#fff' : 'primary.main',
        } : undefined,
    } as const
}

export default ApplyLeavePage
