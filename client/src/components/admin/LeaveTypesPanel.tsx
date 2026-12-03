import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import FormControl from '@mui/material/FormControl'
import FormControlLabel from '@mui/material/FormControlLabel'
import FormHelperText from '@mui/material/FormHelperText'
import FormLabel from '@mui/material/FormLabel'
import InputAdornment from '@mui/material/InputAdornment'
import MenuItem from '@mui/material/MenuItem'
import Radio from '@mui/material/Radio'
import RadioGroup from '@mui/material/RadioGroup'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import {
    SweetAlert,
    AppDialog,
    AppDialogTitle,
    AppDialogContent,
    AppDialogActions,
    cancelBtnSx,
    saveBtnSx,
} from '../ui'
import {
    createLeaveType,
    deleteLeaveType,
    getAnnualLeaves,
    getLeaveTypes,
    updateLeaveType,
    type UpsertLeaveTypeRequest,
} from '../../lib/api'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import { approvalRule, isOpenStatus } from '../../lib/approval-stage'
import { describeAllowance, resolvePerChildTotals } from '../../lib/leave-allowance'
import { fixedAvailability, resolveAvailability } from '../../lib/parental-leave'
import { softBg, type SemanticPalette } from '../../lib/theme-tokens'
import { EmptyQueue } from '../ui/ReviewQueue'
import BeachAccessRoundedIcon from '@mui/icons-material/BeachAccessRounded'
import EventNoteRoundedIcon from '@mui/icons-material/EventNoteRounded'
import LabelRoundedIcon from '@mui/icons-material/LabelRounded'
import SearchRoundedIcon from '@mui/icons-material/SearchRounded'
import StarRoundedIcon from '@mui/icons-material/StarRounded'
import type {
    AttachmentPolicy,
    GenderAvailability,
    LeaveType,
} from '../../lib/types'

/* ─── tokens ─────────────────────────────────────────────────────────────── */


/**
 * Annual leave alone cannot be *disabled*, because it is the type the enforced
 * balance is a budget for — switching it off leaves every employee with an
 * entitlement and nothing to spend it on.
 *
 * Deliberately narrower than `leaveType.isSystem`, which covers Maternity and
 * Paternity too. Those two are protected from renaming and deletion but may be
 * switched off like any other type: an organisation that does not offer them
 * should be able to hide them.
 */
const CANNOT_DISABLE_NAME = 'annual leave'

const HEADER_GRADIENTS: Record<string, string> = {
    annual:      'linear-gradient(135deg, #DBEAFE 0%, #BFDBFE 100%)',
    sick:        'linear-gradient(135deg, #FEE2E2 0%, #FECACA 100%)',
    personal:    'linear-gradient(135deg, #E0E7FF 0%, #C7D2FE 100%)',
    bereavement: 'linear-gradient(135deg, #E5E7EB 0%, #D1D5DB 100%)',
    unpaid:      'linear-gradient(135deg, #F3F4F6 0%, #E5E7EB 100%)',
    maternity:   'linear-gradient(135deg, #FCE7F3 0%, #FBCFE8 100%)',
    paternity:   'linear-gradient(135deg, #DBEAFE 0%, #BAE6FD 100%)',
    military:    'linear-gradient(135deg, #ECFCCB 0%, #D9F99D 100%)',
    default:     'linear-gradient(135deg, #F1F5F9 0%, #E2E8F0 100%)',
}

const COLOR_KEYS = ['annual', 'sick', 'personal', 'bereavement', 'unpaid', 'maternity', 'paternity', 'military', 'default']

type StatusFilter = 'all' | 'enabled' | 'disabled'
type CategoryFilter = 'all' | 'paid' | 'unpaid' | 'special'

interface DerivedType {
    type: LeaveType
    requestsYTD: number
    daysTakenYTD: number
    avgRequest: number
    isMostUsed: boolean
}

function getErrorMessage(error: unknown) {
    return getApiErrorMessage(error, 'Something went wrong. Please try again.')
}

/* "Special leave" is anything not simply there for the taking: it needs a
   document, is restricted to one gender, is a per-child entitlement, or asks for
   a length of service. It used to read the free-text eligibility chip, which an
   admin could set to "Limited" on a type nothing restricted or leave at "All" on
   one that was; the enforced columns are the answer. */
function isSpecial(t: LeaveType) {
    return t.attachmentPolicy === 'Required'
        || resolveAvailability(t) !== 'Both'
        || t.perChildEntitlement
        || (t.minServiceMonths ?? 0) > 0
}

function gradientFor(colorKey: string) {
    return HEADER_GRADIENTS[colorKey] ?? HEADER_GRADIENTS.default
}

/* The card's allowance headline is sized for a short figure — "25" beside a
   small "days/year" — so a per-child type puts its weeks there ("18", or "22–26"
   when the total differs by birth order) and keeps the sentence for the line
   beneath. Before this the whole sentence sat in the 28px headline and a
   22 / 22 / 26 policy wrapped over four lines. */
function perChildHeadline(t: LeaveType) {
    const { first, second, third } = resolvePerChildTotals(t)
    const lo = Math.min(first, second, third)
    const hi = Math.max(first, second, third)
    return { figure: lo === hi ? `${lo}` : `${lo}–${hi}`, differs: lo !== hi }
}

/* ════════════════════════════════════════════════════════════════════════ */

function LeaveTypesPanel() {
    const queryClient = useQueryClient()

    const [createOpen, setCreateOpen] = useState(false)
    const [editType, setEditType] = useState<LeaveType | null>(null)
    const [searchText, setSearchText] = useState('')
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
    const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all')

    const { data: leaveTypes = [], isLoading, isError, error } = useQuery({
        queryKey: ['leaveTypes'],
        queryFn: getLeaveTypes,
    })
    const { data: annualLeaves = [] } = useQuery({
        queryKey: ['annualLeaves'],
        queryFn: getAnnualLeaves,
    })

    const currentYear = new Date().getFullYear()

    const derivedAll: DerivedType[] = useMemo(() => {
        // Aggregate by type id
        const aggBy = new Map<number, { requests: number; days: number }>()
        for (const leave of annualLeaves) {
            if (leave.leaveTypeId == null) continue
            if (leave.status !== 'Approved' && !isOpenStatus(leave.status)) continue
            if (new Date(leave.startDate).getFullYear() !== currentYear) continue
            const agg = aggBy.get(leave.leaveTypeId) ?? { requests: 0, days: 0 }
            agg.requests += 1
            agg.days += leave.totalDays
            aggBy.set(leave.leaveTypeId, agg)
        }

        let topId: number | null = null
        let topCount = -1
        for (const t of leaveTypes) {
            const v = aggBy.get(t.id)
            if (!t.isActive || !v) continue
            if (v.requests > topCount) {
                topCount = v.requests
                topId = t.id
            }
        }

        return leaveTypes.map((t) => {
            const v = aggBy.get(t.id) ?? { requests: 0, days: 0 }
            return {
                type: t,
                requestsYTD: v.requests,
                daysTakenYTD: v.days,
                avgRequest: v.requests > 0 ? +(v.days / v.requests).toFixed(1) : 0,
                isMostUsed: t.id === topId,
            }
        })
    }, [leaveTypes, annualLeaves, currentYear])

    const filtered = useMemo(() => {
        let out = derivedAll
        if (statusFilter === 'enabled') out = out.filter((d) => d.type.isActive)
        else if (statusFilter === 'disabled') out = out.filter((d) => !d.type.isActive)

        if (categoryFilter === 'paid') out = out.filter((d) => d.type.paid && !isSpecial(d.type))
        else if (categoryFilter === 'unpaid') out = out.filter((d) => !d.type.paid)
        else if (categoryFilter === 'special') out = out.filter((d) => isSpecial(d.type))

        if (searchText.trim()) {
            const q = searchText.trim().toLowerCase()
            out = out.filter((d) =>
                d.type.name.toLowerCase().includes(q) ||
                d.type.description.toLowerCase().includes(q)
            )
        }
        return [...out].sort((a, b) => a.type.name.localeCompare(b.type.name))
    }, [derivedAll, statusFilter, categoryFilter, searchText])

    const filtersActive = statusFilter !== 'all' || categoryFilter !== 'all' || searchText.trim() !== ''
    const clearFilters = () => {
        setSearchText('')
        setStatusFilter('all')
        setCategoryFilter('all')
    }

    /*
     * The built-in types render in their own group ahead of the rest, because what
     * sets them apart is a rule an admin runs into rather than reads: they can be
     * reconfigured and disabled freely, but never renamed or deleted. That used to
     * surface only once the edit dialog opened on a greyed-out name, or on pressing
     * a delete button that was not there.
     *
     * Split over "filtered" rather than "derivedAll", so search and the two filters
     * keep meaning exactly what they did -- the grouping is a rendering decision,
     * not a third filter. "isSystem" is server-derived from the name
     * (Domain/SystemLeaveTypes.cs), so there is no client-side list to keep in step.
     */
    const builtIn = useMemo(() => filtered.filter((d) => d.type.isSystem), [filtered])
    const custom = useMemo(() => filtered.filter((d) => !d.type.isSystem), [filtered])

    /* Aggregate stats */
    const totalActive = derivedAll.filter((d) => d.type.isActive).length
    const totalRequestsYTD = derivedAll.reduce((s, d) => s + d.requestsYTD, 0)
    const totalDaysYTD = derivedAll.reduce((s, d) => s + d.daysTakenYTD, 0)
    const mostUsed = derivedAll
        .filter((d) => d.type.isActive)
        .sort((a, b) => b.requestsYTD - a.requestsYTD)[0]

    /* Mutations */
    const createMutation = useMutation({
        mutationFn: createLeaveType,
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['leaveTypes'] })
            setCreateOpen(false)
        },
    })
    const updateMutation = useMutation({
        mutationFn: ({ id, payload }: { id: number; payload: UpsertLeaveTypeRequest }) =>
            updateLeaveType(id, payload),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['leaveTypes'] })
            setEditType(null)
        },
    })
    const deleteMutation = useMutation({
        mutationFn: deleteLeaveType,
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['leaveTypes'] }),
    })

    const toggleActive = (t: LeaveType) => {
        const payload: UpsertLeaveTypeRequest = {
            name: t.name,
            requiresManagerApproval: t.requiresManagerApproval,
            requiresHrApproval: !!t.requiresHrApproval,
            isActive: !t.isActive,
            affectsBalance: t.affectsBalance,
            icon: t.icon,
            colorKey: t.colorKey,
            description: t.description,
            paid: t.paid,
            attachmentPolicy: t.attachmentPolicy,
            /* This toggle resubmits the whole leave type, so it has to agree with the
               edit dialog: a per-child type carries no flat allowance, and sending
               the stored one back would restore a figure the dialog had cleared. */
            defaultAllowance: t.supportsPerChildEntitlement ? 0 : t.defaultAllowance,
            allowanceUnit: t.allowanceUnit,
            // Same reasoning: a per-child ledger does not roll over, so the dialog
            // offers no cap for one and sends 0.
            maxCarryoverDays: t.supportsPerChildEntitlement ? 0 : t.maxCarryoverDays,
            perChildEntitlement: t.perChildEntitlement,
            perChildTotalWeeks: t.perChildTotalWeeks,
            // Sent back as stored, null included — null is "same as the first
            // child", and a toggle that turned it into 0 or dropped it would
            // silently flatten a 22 / 22 / 26 policy back to 22 for everyone.
            perChildTotalWeeksSecondChild: t.perChildTotalWeeksSecondChild ?? null,
            perChildTotalWeeksThirdChildOnwards: t.perChildTotalWeeksThirdChildOnwards ?? null,
            perChildWeeksPerYear: t.perChildWeeksPerYear,
            childEligibleUntilAge: t.childEligibleUntilAge,
            accrualNotes: t.accrualNotes,
            minNoticeDays: t.minNoticeDays,
            maxConsecutiveDays: t.maxConsecutiveDays,
            halfDayAllowed: t.halfDayAllowed,
            // A full replace that left this out would reopen a men-only type to
            // everyone the moment somebody flipped Enabled. Resolved rather than
            // copied: a built-in type sends its fixed value whatever the row says,
            // so a stale row cannot be echoed back into a refusal.
            availableTo: resolveAvailability(t),
            // Left out, this full replace would drop a type's service requirement
            // the moment somebody flipped Enabled. `?? 0` for a response predating
            // the column, which the server reads as no minimum anyway.
            minServiceMonths: t.minServiceMonths ?? 0,
            // Left out, flipping Enabled would quietly turn pro-rating off for the
            // whole company. `?? false` for a response predating the column.
            proRateFirstYear: t.proRateFirstYear ?? false,
        }
        updateMutation.mutate({ id: t.id, payload })
    }

    // One card, wherever it lands. Shared by both sections so the two groups stay
    // two headings over one card, rather than two cards that can drift apart.
    const renderCard = (d: DerivedType) => (
        <LeaveTypeCard
            key={d.type.id}
            derived={d}
            onEdit={() => setEditType(d.type)}
            onToggle={() => toggleActive(d.type)}
            onDelete={async () => {
                // The card hides the delete button for these, so this is a backstop
                // rather than the usual path. The server refuses it regardless
                // (DeleteLeaveType).
                if (d.type.isSystem) {
                    await SweetAlert.fire({
                        title: 'Built-in leave type',
                        text: `${d.type.name} is built in and cannot be deleted. You can disable it instead if you don't offer it.`,
                        icon: 'info',
                    })
                    return
                }
                const result = await SweetAlert.fire({
                    title: `Delete "${d.type.name}"?`,
                    text: 'This will fail if leave requests use it.',
                    icon: 'warning',
                    showCancelButton: true,
                    confirmButtonText: 'Yes, delete',
                    cancelButtonText: 'Cancel',
                    confirmButtonColor: '#EF4444',
                    reverseButtons: true,
                })
                if (result.isConfirmed) deleteMutation.mutate(d.type.id)
            }}
        />
    )

    if (isLoading) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress size={28} /></Box>
    }
    if (isError) {
        return <Box sx={{ p: 2 }}><Alert severity="error">{getErrorMessage(error)}</Alert></Box>
    }

    return (
        <Box>
            {deleteMutation.isError && (
                <Alert severity="error" sx={{ mb: 2 }}>{getErrorMessage(deleteMutation.error)}</Alert>
            )}

            <Box sx={{ fontSize: 13, color: 'text.secondary', mb: '12px' }}>
                What employees can request, and the rules each type follows. Open a card to edit it; Enabled controls whether it is offered.
            </Box>

            {/* Stats row */}
            <Box sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' },
                gap: '12px', mb: '14px',
            }}>
                <StatCard
                    label="Active types"
                    tone="primary"
                    icon={<LabelRoundedIcon />}
                    value={String(totalActive)}
                    sub={`of ${derivedAll.length} configured · ${derivedAll.length - totalActive} disabled`}
                />
                <StatCard
                    label="Requests YTD"
                    tone="info"
                    icon={<EventNoteRoundedIcon />}
                    value={String(totalRequestsYTD)}
                    sub={`across all leave types · avg ${totalActive > 0 ? Math.round(totalRequestsYTD / totalActive) : 0} per type`}
                />
                <StatCard
                    label="Total days taken"
                    tone="success"
                    icon={<BeachAccessRoundedIcon />}
                    value={String(totalDaysYTD)}
                    sub="days off used by all employees"
                />
                <StatCard
                    label="Most used"
                    tone="warning"
                    icon={<StarRoundedIcon />}
                    value={mostUsed ? `${mostUsed.type.icon} ${mostUsed.type.name.replace(' Leave', '').replace(' Days', '')}` : '—'}
                    valueSize={18}
                    sub={mostUsed && totalRequestsYTD > 0
                        ? `${mostUsed.requestsYTD} requests · ${Math.round((mostUsed.requestsYTD / totalRequestsYTD) * 100)}% of all`
                        : 'no usage this year'}
                />
            </Box>

            {/* Toolbar */}
            <Box sx={{
                bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px',
                p: '10px 12px', display: 'flex', gap: '10px', flexWrap: 'wrap',
                alignItems: 'center', mb: '14px',
            }}>
                <Box sx={{ flex: 1, minWidth: 200, maxWidth: 320, position: 'relative' }}>
                    <SearchRoundedIcon sx={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', fontSize: 17, color: 'text.disabled', pointerEvents: 'none' }} />
                    <Box
                        component="input"
                        type="search"
                        aria-label="Search leave types"
                        placeholder="Search leave types…"
                        value={searchText}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchText(e.target.value)}
                        sx={{
                            width: '100%', p: '7px 10px 7px 32px', fontSize: 13, fontFamily: 'inherit',
                            border: '1px solid', borderColor: 'divider', borderRadius: '6px', outline: 'none',
                            bgcolor: 'background.paper', color: 'text.primary',
                            '&::placeholder': { color: 'text.disabled' },
                            '&:focus': { borderColor: 'primary.main' },
                        }}
                    />
                </Box>
                <SelectFilter
                    value={statusFilter}
                    onChange={(v) => setStatusFilter(v as StatusFilter)}
                    options={[
                        { value: 'all', label: `All statuses (${derivedAll.length})` },
                        { value: 'enabled', label: `Enabled (${totalActive})` },
                        { value: 'disabled', label: `Disabled (${derivedAll.length - totalActive})` },
                    ]}
                />
                <SelectFilter
                    value={categoryFilter}
                    onChange={(v) => setCategoryFilter(v as CategoryFilter)}
                    options={[
                        { value: 'all', label: 'All categories' },
                        { value: 'paid', label: 'Paid leave' },
                        { value: 'unpaid', label: 'Unpaid leave' },
                        { value: 'special', label: 'Special leave' },
                    ]}
                />
                {filtersActive && (
                    <Button size="small" onClick={clearFilters} sx={{ textTransform: 'none', fontSize: 12, fontWeight: 600 }}>
                        Clear filters
                    </Button>
                )}
                <Box sx={{ flex: 1 }} />
                <Box
                    component="button"
                    onClick={() => setCreateOpen(true)}
                    sx={{
                        bgcolor: 'primary.main', color: '#fff', border: 'none', borderRadius: '6px',
                        px: '14px', py: '7px', fontSize: 13, fontWeight: 500, cursor: 'pointer',
                        fontFamily: 'inherit', whiteSpace: 'nowrap',
                        '&:hover': { bgcolor: 'primary.dark' },
                    }}
                >
                    + New leave type
                </Box>
            </Box>

            {/* Cards, grouped: the built-in types first, then the ones an admin made */}
            {filtered.length === 0 ? (
                <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px' }}>
                    <EmptyQueue
                        title="No leave types match"
                        body="No leave types match the current filters."
                    />
                    {filtersActive && (
                        <Box sx={{ textAlign: 'center', pb: 3 }}>
                            <Button size="small" onClick={clearFilters} sx={{ textTransform: 'none', fontWeight: 600 }}>Clear filters</Button>
                        </Box>
                    )}
                </Box>
            ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
                    {/*
                     * Rendered only when the filters left something in it: a heading
                     * over an empty grid reads as a group that lost its cards rather
                     * than one the search excluded.
                     */}
                    {builtIn.length > 0 && (
                        <LeaveTypeSection
                            label="Built-in leave types"
                            count={builtIn.length}
                            subtitle="Provided by the app. Reconfigure or disable them freely — they cannot be renamed or deleted."
                        >
                            {builtIn.map(renderCard)}
                        </LeaveTypeSection>
                    )}
                    {/*
                     * The custom section carries the create card, since a built-in
                     * type cannot be created, and so renders even with nothing in it
                     * — an org with no custom types yet is exactly when that card is
                     * worth having. (Unreachable with both groups empty: this whole
                     * branch is the non-empty one.)
                     */}
                    <LeaveTypeSection label="Custom leave types" count={custom.length}>
                        {custom.map(renderCard)}
                        <AddCard onClick={() => setCreateOpen(true)} />
                    </LeaveTypeSection>
                </Box>
            )}

            <LeaveTypeFormDialog
                key={createOpen ? 'lt-create-open' : 'lt-create-closed'}
                open={createOpen}
                title="New Leave Type"
                isPending={createMutation.isPending}
                error={createMutation.error}
                onClose={() => setCreateOpen(false)}
                onSubmit={(payload) => createMutation.mutate(payload)}
            />

            <LeaveTypeFormDialog
                key={editType ? `lt-edit-${editType.id}` : 'lt-edit-none'}
                open={!!editType}
                title="Edit Leave Type"
                initial={editType ?? undefined}
                isPending={updateMutation.isPending}
                error={updateMutation.error}
                onClose={() => setEditType(null)}
                onSubmit={(payload) => editType && updateMutation.mutate({ id: editType.id, payload })}
            />
        </Box>
    )
}

/* ════════════════════════════════════════════════════════════════════════ */
/* Card                                                                     */
/* ════════════════════════════════════════════════════════════════════════ */

function LeaveTypeCard({ derived, onEdit, onToggle, onDelete }: {
    derived: DerivedType
    onEdit: () => void
    onToggle: () => void
    onDelete: () => void
}) {
    const { type: t, requestsYTD, daysTakenYTD, avgRequest, isMostUsed } = derived
    const isSystem = !!t.isSystem
    const cannotDisable = t.name.trim().toLowerCase() === CANNOT_DISABLE_NAME

    return (
        <Box sx={{
            bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '12px',
            overflow: 'hidden', transition: 'all 0.15s',
            display: 'flex', flexDirection: 'column',
            opacity: t.isActive ? 1 : 0.65,
            '&:hover': { transform: 'translateY(-2px)', boxShadow: '0 6px 20px rgba(0,0,0,0.06)' },
        }}>
            {/* Header */}
            <Box sx={{
                p: '18px 20px', position: 'relative', overflow: 'hidden',
                borderBottom: '1px solid #F3F4F6',
                background: t.isActive ? gradientFor(t.colorKey) : '#E5E7EB',
            }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <Box sx={{ minWidth: 0 }}>
                        <Box sx={{
                            fontSize: 36, lineHeight: 1, mb: '10px',
                            filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.1))',
                        }}>
                            {t.icon}
                        </Box>
                        <Box sx={{ fontSize: 18, fontWeight: 700, color: 'text.primary', lineHeight: 1.2, mb: '4px' }}>
                            {t.name}
                        </Box>
                        {t.description && (
                            <Box sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5, maxWidth: '90%' }}>
                                {t.description}
                            </Box>
                        )}
                    </Box>
                    <Box sx={{ display: 'flex', gap: '4px' }}>
                        <HeaderIconBtn title="Edit" onClick={onEdit}>✏️</HeaderIconBtn>
                        {!isSystem && (
                            <HeaderIconBtn title="Delete" onClick={onDelete}>🗑</HeaderIconBtn>
                        )}
                    </Box>
                </Box>
            </Box>

            {/* Toggle row */}
            <Box sx={{
                display: 'flex', alignItems: 'center', gap: '8px',
                p: '10px 20px', bgcolor: 'action.hover', borderBottom: '1px solid #F3F4F6',
            }}>
                <Switch
                    size="small"
                    checked={t.isActive}
                    onChange={onToggle}
                    disabled={cannotDisable && t.isActive}
                    sx={{
                        '& .MuiSwitch-switchBase.Mui-checked': { color: 'success.main' },
                        '& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track': { backgroundColor: 'success.main' },
                    }}
                />
                <Box sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary' }}>
                    {t.isActive ? 'Enabled' : 'Disabled'}
                </Box>
                <Box sx={{ fontSize: 11, color: 'text.secondary' }}>
                    · {t.isActive ? 'available to employees' : 'hidden from leave requests'}
                </Box>
            </Box>

            {/* Allowance */}
            <Box sx={{
                p: '16px 20px', borderBottom: '1px solid #F3F4F6',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px',
            }}>
                <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                    <Box sx={{ fontSize: 10, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600, mb: '2px' }}>
                        Allowance
                    </Box>
                    <Box sx={{ fontSize: 28, fontWeight: 700, color: 'text.primary', lineHeight: 1 }}>
                        {t.perChildEntitlement ? (
                            <>
                                {perChildHeadline(t).figure}
                                <Box component="span" sx={{ fontSize: 14, color: 'text.secondary', fontWeight: 500, ml: '4px' }}>
                                    weeks per child
                                </Box>
                            </>
                        ) : (
                            <>
                                {t.defaultAllowance}
                                <Box component="span" sx={{ fontSize: 14, color: 'text.secondary', fontWeight: 500, ml: '4px' }}>
                                    {t.allowanceUnit}
                                </Box>
                            </>
                        )}
                    </Box>
                    {/* The rest of the per-child policy: the full sentence when the
                        total differs by birth order, since the headline can only
                        show the range; otherwise just the yearly cap. */}
                    {t.perChildEntitlement && (
                        <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '4px' }}>
                            {perChildHeadline(t).differs
                                ? describeAllowance(t)
                                : `Max ${t.perChildWeeksPerYear} weeks per child per leave year`}
                        </Box>
                    )}
                    {/* Three readings to keep apart, and a fourth case with nothing to
                        say: a per-child ledger is bounded by the child's age, not by
                        the leave year, so it does not roll over at all. */}
                    {!t.perChildEntitlement && (
                        <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '4px' }}>
                            {t.maxCarryoverDays === null
                                ? 'All unused days carry over'
                                : t.maxCarryoverDays > 0
                                    ? `Carries over up to ${t.maxCarryoverDays} days`
                                    : 'No carryover — unused days expire at year end'}
                        </Box>
                    )}
                    {t.accrualNotes && (
                        <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '4px' }}>{t.accrualNotes}</Box>
                    )}
                </Box>
                <Box
                    component="button"
                    onClick={onEdit}
                    sx={{
                        fontSize: 11, color: 'primary.main', bgcolor: 'transparent',
                        border: '1px solid #C7D7F7', px: '10px', py: '4px',
                        borderRadius: '6px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 500,
                        '&:hover': { bgcolor: softBg('primary') },
                    }}
                >
                    Edit
                </Box>
            </Box>

            {/* Rules */}
            <Box sx={{ p: '12px 20px', borderBottom: '1px solid #F3F4F6' }}>
                <Box sx={{ fontSize: 10, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600, mb: '10px' }}>
                    Rules & approval
                </Box>
                <Rule
                    ok={t.paid}
                    label={t.paid ? <><strong>Paid leave</strong> · counts against balance</> : <><strong>Unpaid</strong> · no balance deduction, no pay</>}
                />
                <ApprovalRuleLine type={t} />
                <AttachmentRule policy={t.attachmentPolicy} />
                <Rule
                    ok={true}
                    glyph={t.minNoticeDays > 0 ? '📅' : '⚡'}
                    label={t.minNoticeDays > 0
                        ? <>Minimum <strong>{t.minNoticeDays} days notice</strong> required</>
                        : <>Same-day requests allowed</>}
                />
                {t.halfDayAllowed && <Rule ok={true} label={<>Half-day requests allowed</>} />}
                {t.maxConsecutiveDays > 0 && (
                    <Rule
                        ok={true}
                        glyph="📏"
                        label={<>Max <strong>{t.maxConsecutiveDays} consecutive days</strong> per request</>}
                    />
                )}
                {(t.minServiceMonths ?? 0) > 0 && (
                    <Rule
                        ok={true}
                        glyph="🗓️"
                        label={<>Available after <strong>{t.minServiceMonths} {t.minServiceMonths === 1 ? 'month' : 'months'} of service</strong></>}
                    />
                )}
                {t.proRateFirstYear && !t.perChildEntitlement && (
                    <Rule
                        ok={true}
                        glyph="📐"
                        label={<>First year <strong>pro-rated from the start date</strong> · remaining months ÷ 12</>}
                    />
                )}
            </Box>

            {/* Who the type is offered to: the enforced answer, resolved the same
                way the dialog and the leave forms resolve it, so a built-in type
                reads right whatever its row says. A free-text chip used to sit here
                too, typed by the admin and read by no rule, so it could promise a
                restriction nothing applied. */}
            <Box sx={{
                p: '10px 20px', display: 'flex', flexWrap: 'wrap', gap: '4px',
                alignItems: 'center', bgcolor: 'action.hover',
            }}>
                <Box sx={{ fontSize: 10, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600, mr: '4px' }}>
                    Available to
                </Box>
                <Box sx={{
                    display: 'inline-flex', alignItems: 'center',
                    px: '8px', py: '2px', borderRadius: '10px',
                    fontSize: 10, fontWeight: 500,
                    bgcolor: resolveAvailability(t) === 'Both' ? softBg('success') : softBg('warning'),
                    color: resolveAvailability(t) === 'Both' ? 'success.dark' : 'warning.dark',
                }}>
                    {resolveAvailability(t) === 'Both' ? 'All employees' : `${resolveAvailability(t)} only`}
                </Box>
            </Box>

            {/* Footer stats */}
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1px', bgcolor: 'divider', mt: 'auto' }}>
                <FooterStat
                    label="Requests YTD"
                    value={String(requestsYTD)}
                    sub={isMostUsed && requestsYTD > 0 ? '★ most used' : 'employees'}
                />
                <FooterStat label="Days taken" value={String(daysTakenYTD)} sub="YTD across org" />
                <FooterStat label="Avg request" value={avgRequest > 0 ? String(avgRequest) : '—'} sub="days per request" />
            </Box>
        </Box>
    )
}

function AttachmentRule({ policy }: { policy: AttachmentPolicy }) {
    if (policy === 'Required') {
        return (
            <Rule
                ok={true}
                label={<><strong>Document required before approval</strong> (e.g. call-up papers, medical certificate)</>}
            />
        )
    }
    if (policy === 'Optional') {
        return (
            <Rule
                ok={true}
                glyph="~"
                glyphColor={'warning.main'}
                label={<>Attachment <strong>encouraged</strong> (faster approval with doctor's note)</>}
            />
        )
    }
    return <Rule ok={false} label={<>No attachment needed</>} />
}

/** The one-line reading of the two approval switches — see lib/approval-stage.ts. */
function ApprovalRuleLine({ type }: { type: LeaveType }) {
    switch (approvalRule(type)) {
        case 'manager-then-hr':
            return <Rule ok label={<>Requires <strong>manager, then HR</strong> approval</>} />
        case 'hr':
            return <Rule ok label={<strong>Requires HR approval</strong>} />
        case 'manager':
            return <Rule ok label={<strong>Requires manager approval</strong>} />
        default:
            return <Rule ok={false} label={<>Auto-approved (no review)</>} />
    }
}

function Rule({ ok, label, glyph, glyphColor }: {
    ok: boolean
    label: React.ReactNode
    glyph?: string
    glyphColor?: string
}) {
    return (
        <Box sx={{
            display: 'grid', gridTemplateColumns: '18px 1fr', gap: '8px',
            py: '5px', alignItems: 'flex-start',
            fontSize: 12, color: 'text.primary',
        }}>
            <Box sx={{
                color: glyphColor ?? (ok ? 'success.main' : 'text.disabled'),
                fontWeight: 700, lineHeight: 1.5,
            }}>
                {glyph ?? (ok ? '✓' : '○')}
            </Box>
            <Box sx={{ lineHeight: 1.5, '& strong': { color: 'text.primary', fontWeight: 600 } }}>
                {label}
            </Box>
        </Box>
    )
}

function FooterStat({ label, value, sub }: { label: string; value: string; sub: string }) {
    return (
        <Box sx={{ bgcolor: 'background.paper', p: '12px 14px', textAlign: 'center' }}>
            <Box sx={{ fontSize: 10, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.05em', mb: '4px' }}>
                {label}
            </Box>
            <Box sx={{ fontSize: 17, fontWeight: 700, color: 'text.primary', lineHeight: 1 }}>{value}</Box>
            <Box sx={{ fontSize: 10, color: 'text.secondary', mt: '2px' }}>{sub}</Box>
        </Box>
    )
}

function HeaderIconBtn({ title, onClick, children }: {
    title: string
    onClick: () => void
    children: React.ReactNode
}) {
    return (
        <Box
            component="button"
            title={title}
            onClick={(e: React.MouseEvent) => { e.stopPropagation(); onClick() }}
            sx={{
                width: 28, height: 28, borderRadius: '6px',
                bgcolor: 'rgba(255,255,255,0.6)', border: 'none',
                cursor: 'pointer', fontFamily: 'inherit',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 12, lineHeight: 1,
                backdropFilter: 'blur(4px)',
                '&:hover': { bgcolor: 'rgba(255,255,255,0.9)' },
            }}
        >
            {children}
        </Box>
    )
}

/**
 * A labelled group of leave-type cards. The label doubles as the section's
 * accessible name, so "which group is this card in" is a question the DOM can
 * answer rather than one you settle by counting siblings.
 */
function LeaveTypeSection({ label, count, subtitle, children }: {
    label: string
    count: number
    subtitle?: string
    children: React.ReactNode
}) {
    return (
        <Box component="section" aria-label={label}>
            <Box sx={{ mb: '12px' }}>
                <Box sx={{
                    fontSize: 11, fontWeight: 700, letterSpacing: '0.07em',
                    textTransform: 'uppercase', color: 'text.secondary',
                }}>
                    {label} · {count}
                </Box>
                {subtitle && (
                    <Box sx={{ fontSize: 12, color: 'text.secondary', mt: '4px', maxWidth: 620 }}>
                        {subtitle}
                    </Box>
                )}
            </Box>
            <Box sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
                gap: '14px',
            }}>
                {children}
            </Box>
        </Box>
    )
}

function AddCard({ onClick }: { onClick: () => void }) {
    return (
        <Box
            component="button"
            onClick={onClick}
            sx={{
                bgcolor: 'action.hover', border: `2px dashed #D1D5DB`,
                borderRadius: '12px', p: '40px 20px', minHeight: 460,
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', fontFamily: 'inherit', textAlign: 'center',
                color: 'text.secondary', transition: 'all 0.15s',
                '&:hover': { borderColor: 'primary.main', bgcolor: softBg('primary'), transform: 'translateY(-2px)' },
            }}
        >
            <Box sx={{
                width: 56, height: 56, borderRadius: '50%',
                bgcolor: 'background.paper', border: '2px dashed #D1D5DB',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 24, color: 'text.secondary', mb: '12px',
            }}>+</Box>
            <Box sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary', mb: '4px' }}>Create a new leave type</Box>
            <Box sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5 }}>
                Define allowance, approval rules,<br/>and eligibility for your organization
            </Box>
        </Box>
    )
}

/* ════════════════════════════════════════════════════════════════════════ */
/* Small UI bits                                                             */
/* ════════════════════════════════════════════════════════════════════════ */

function StatCard({ label, value, sub, tone, icon, valueSize = 26 }: {
    label: string
    value: string
    sub: string
    tone: SemanticPalette
    icon: React.ReactNode
    valueSize?: number
}) {
    return (
        <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '12px', p: '14px 16px' }}>
            <Box sx={{ fontSize: 11, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.05em', mb: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Box component="span" sx={{
                    width: 24, height: 24, borderRadius: '7px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    bgcolor: softBg(tone), color: `${tone}.main`, '& svg': { fontSize: 15 },
                }}>
                    {icon}
                </Box>
                {label}
            </Box>
            <Box sx={{ fontSize: valueSize, fontWeight: 700, color: 'text.primary', lineHeight: 1 }}>{value}</Box>
            <Box sx={{ fontSize: 11, color: 'text.secondary', mt: '6px' }}>{sub}</Box>
        </Box>
    )
}

function SelectFilter({ value, onChange, options }: {
    value: string
    onChange: (v: string) => void
    options: { value: string; label: string }[]
}) {
    return (
        <Box
            component="select"
            value={value}
            onChange={(e: React.ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}
            sx={{
                fontSize: 12, fontFamily: 'inherit', p: '7px 10px',
                border: '1px solid', borderColor: 'divider', borderRadius: '6px',
                color: 'text.primary', bgcolor: 'background.paper', outline: 'none', cursor: 'pointer',
                '&:focus': { borderColor: 'primary.main' },
            }}
        >
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Box>
    )
}

/* ════════════════════════════════════════════════════════════════════════ */
/* Form dialog                                                               */
/* ════════════════════════════════════════════════════════════════════════ */

function LeaveTypeFormDialog(props: {
    open: boolean
    title: string
    initial?: LeaveType
    isPending: boolean
    error: Error | null
    onClose: () => void
    onSubmit: (payload: UpsertLeaveTypeRequest) => void
}) {
    const i = props.initial
    // False on the create dialog, which has no `initial` — a new type is never
    // built in, and the server would refuse the name anyway as already taken.
    const isSystem = !!i?.isSystem
    const [name, setName] = useState(i?.name ?? '')
    const [icon, setIcon] = useState(i?.icon ?? '🏷️')
    const [colorKey, setColorKey] = useState<string>(i?.colorKey ?? 'default')
    const [description, setDescription] = useState(i?.description ?? '')
    const [requiresManagerApproval, setRequiresManagerApproval] = useState(i?.requiresManagerApproval ?? true)
    const [requiresHrApproval, setRequiresHrApproval] = useState(!!i?.requiresHrApproval)
    const [isActive, setIsActive] = useState(i?.isActive ?? true)
    const [affectsBalance, setAffectsBalance] = useState(i?.affectsBalance ?? false)
    const [paid, setPaid] = useState(i?.paid ?? true)
    const [attachmentPolicy, setAttachmentPolicy] = useState<AttachmentPolicy>(i?.attachmentPolicy ?? 'None')
    const [defaultAllowance, setDefaultAllowance] = useState<number>(i?.defaultAllowance ?? 0)
    const [allowanceUnit, setAllowanceUnit] = useState(i?.allowanceUnit ?? 'days/year')
    /* Blank is a value here, not an empty field: it is "no cap, everything carries",
       the one reading the allowance cannot bound. So the state holds '' rather than
       coercing to 0, which means the opposite. A new type starts at 0 — nothing
       carries over until someone says otherwise. */
    const [maxCarryoverDays, setMaxCarryoverDays] = useState<number | ''>(i ? i.maxCarryoverDays ?? '' : 0)
    const [accrualNotes, setAccrualNotes] = useState(i?.accrualNotes ?? '')
    const [minNoticeDays, setMinNoticeDays] = useState<number>(i?.minNoticeDays ?? 0)
    const [maxConsecutiveDays, setMaxConsecutiveDays] = useState<number>(i?.maxConsecutiveDays ?? 0)
    const [minServiceMonths, setMinServiceMonths] = useState<number>(i?.minServiceMonths ?? 0)
    /* Scales this type's own allowance for a mid-year joiner. Enforced by the
       server for the balance type and mirrored on the balance rows for every
       other; a per-child type has no yearly allowance to scale, the server refuses
       the switch on one, and the dialog hides it. */
    const [proRateFirstYear, setProRateFirstYear] = useState(i?.proRateFirstYear ?? false)
    const [halfDayAllowed, setHalfDayAllowed] = useState(i?.halfDayAllowed ?? false)
    /* Who the type is offered to. Read-only on the three built-in types, where it
       is what the type is rather than a setting (Annual Leave for everyone,
       Maternity Leave for women, Paternity Leave for men) — the server's derived
       flag says which, and the server refuses a change regardless. A new type
       starts open to everyone. */
    /* The name decides first, the server's flag second: an API built before the
       column sends neither field, and a Maternity row the migration has not reached
       still says Both — the dialog must show Female, read-only, regardless. */
    const fixedAvailableTo = i ? fixedAvailability(i.name) : undefined
    const availabilityLocked = fixedAvailableTo !== undefined || !!i?.availabilityLocked
    const [availableTo, setAvailableTo] = useState<GenderAvailability>(
        fixedAvailableTo ?? i?.availableTo ?? 'Both',
    )
    /* Not a setting an admin chooses — Maternity and Paternity Leave keep a per-child
       ledger and no other type may. Taken from the server's derived flag rather than
       the stored `perChildEntitlement` column, so one of those two still shows its
       section on a database that predates the rule and has the column at 0. */
    const perChildEntitlement = !!i?.supportsPerChildEntitlement

    /* `||` rather than `??`: a stored 0 has to fall back too, not just a missing
       value. The server refuses a 0 total/cap/age on a per-child type, so leaving a
       0 in the field would open the dialog already invalid with no way to tell why —
       reachable on any database configured before this section became unconditional.
       The paternity policy is the default; maternity's real numbers are an admin's
       to set. */
    const [perChildTotalWeeks, setPerChildTotalWeeks] = useState(i?.perChildTotalWeeks || 18)
    /* The total can differ by birth order — 22 weeks for the 1st and 2nd child, 26
       from the 3rd is the maternity policy this exists for. A blank later column
       means "the same as the one before it" (resolvePerChildTotals), so the
       fields open pre-filled with that reading and the admin only has to change
       the ones that differ. */
    const storedTotals = i ? resolvePerChildTotals({ ...i, perChildTotalWeeks: i.perChildTotalWeeks || 18 }) : undefined
    const [perChildTotalWeeksSecondChild, setPerChildTotalWeeksSecondChild] = useState(storedTotals?.second || 18)
    const [perChildTotalWeeksThirdChildOnwards, setPerChildTotalWeeksThirdChildOnwards] = useState(storedTotals?.third || 18)
    const smallestPerChildTotal = Math.min(perChildTotalWeeks, perChildTotalWeeksSecondChild, perChildTotalWeeksThirdChildOnwards)
    const [perChildWeeksPerYear, setPerChildWeeksPerYear] = useState(i?.perChildWeeksPerYear || 5)
    const [childEligibleUntilAge, setChildEligibleUntilAge] = useState(i?.childEligibleUntilAge || 15)

    const submit = () => {
        props.onSubmit({
            name: name.trim(),
            icon: icon.trim() || '🏷️',
            colorKey,
            description: description.trim(),
            requiresManagerApproval,
            requiresHrApproval,
            isActive,
            // A per-child type keeps its own ledger and must never also be deducted
            // from the pooled balance — the server refuses that combination, and one
            // day of leave counted in both would be charged twice. The switch below
            // is disabled for these types; this makes sure a stale value cannot be
            // submitted either.
            affectsBalance: perChildEntitlement ? false : affectsBalance,
            paid,
            attachmentPolicy,
            // A per-child type has no flat allowance — see the hidden field below.
            defaultAllowance: perChildEntitlement ? 0 : Number(defaultAllowance) || 0,
            allowanceUnit: allowanceUnit.trim() || 'days/year',
            // A per-child ledger does not roll over at year end, so there is no cap to
            // set for one. Otherwise a blank field is null — no cap — which `|| 0`
            // would have turned into its opposite.
            maxCarryoverDays: perChildEntitlement ? 0 : maxCarryoverDays === '' ? null : Number(maxCarryoverDays),
            perChildEntitlement,
            perChildTotalWeeks: Number(perChildTotalWeeks) || 0,
            // Always sent as numbers: the fields are pre-filled, so a blank cannot
            // reach here. `|| null` is only for a type that is not per-child, whose
            // fields never rendered and whose columns should stay blank.
            perChildTotalWeeksSecondChild: perChildEntitlement ? Number(perChildTotalWeeksSecondChild) || null : null,
            perChildTotalWeeksThirdChildOnwards: perChildEntitlement ? Number(perChildTotalWeeksThirdChildOnwards) || null : null,
            perChildWeeksPerYear: Number(perChildWeeksPerYear) || 0,
            childEligibleUntilAge: Number(childEligibleUntilAge) || 0,
            accrualNotes: accrualNotes.trim(),
            minNoticeDays: Number(minNoticeDays) || 0,
            maxConsecutiveDays: Number(maxConsecutiveDays) || 0,
            halfDayAllowed,
            // The fixed value for a built-in type, so the radios being disabled is
            // not the only thing standing between a stale row and a refusal.
            availableTo: fixedAvailableTo ?? availableTo,
            minServiceMonths: Number(minServiceMonths) || 0,
            proRateFirstYear: perChildEntitlement ? false : proRateFirstYear,
        })
    }

    return (
        <AppDialog open={props.open} onClose={props.onClose} maxWidth="sm">
            <AppDialogTitle>{props.title}</AppDialogTitle>
            <AppDialogContent>
                <Stack spacing={2}>
                    {/* Identity */}
                    <Stack direction="row" spacing={2}>
                        <TextField
                            label="Icon"
                            value={icon}
                            onChange={(e) => setIcon(e.target.value)}
                            sx={{ width: 90 }}
                            inputProps={{ maxLength: 8 }}
                            helperText="emoji"
                        />
                        {/* Built-in types keep their name — other code finds them by
                            it. Read-only rather than disabled, so the name still
                            reads as a filled-in value instead of greyed-out
                            placeholder text, and so it is still submitted back
                            unchanged. maxLength is restated because slotProps.htmlInput
                            replaces inputProps rather than merging with it. */}
                        <TextField
                            label="Name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            fullWidth
                            required
                            slotProps={{ htmlInput: { maxLength: 100, readOnly: isSystem } }}
                            helperText={isSystem ? 'Built-in leave type — the name cannot be changed.' : undefined}
                        />
                    </Stack>

                    <TextField
                        label="Description"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        fullWidth
                        multiline
                        minRows={2}
                        inputProps={{ maxLength: 300 }}
                    />

                    <TextField
                        select
                        label="Color theme"
                        value={colorKey}
                        onChange={(e) => setColorKey(e.target.value)}
                        fullWidth
                    >
                        {COLOR_KEYS.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
                    </TextField>

                    {/* Allowance. Hidden for a per-child type, whose budget is the three
                        numbers below and not a flat figure per employee — the card has
                        always quoted those instead, and an input nothing reads only
                        invites an admin to set a number that does nothing. The payload
                        sends 0 for these, so Maternity Leave's seeded 90 clears on the
                        first save rather than lingering invisibly. */}
                    {!perChildEntitlement && (
                        <Stack direction="row" spacing={2}>
                            <TextField
                                label="Allowance"
                                type="number"
                                value={defaultAllowance}
                                onChange={(e) => setDefaultAllowance(Number(e.target.value))}
                                inputProps={{ min: 0, max: 365 }}
                                sx={{ width: 180 }}
                            />
                            <TextField
                                label="Unit"
                                value={allowanceUnit}
                                onChange={(e) => setAllowanceUnit(e.target.value)}
                                fullWidth
                                helperText="e.g. days/year, days/event"
                            />
                        </Stack>
                    )}
                    {/* The cap belongs beside the allowance it bounds — and is bounded
                        by it: a cap larger than the allowance (80 against 23 days) is
                        only reachable after years of taking no leave at all, so it
                        reads like a limit and behaves like none. That policy is real,
                        but it is the blank field, not an unreachable number.

                        Hidden for a per-child type, like the allowance above it: that
                        ledger is bounded by the child's age, not by the leave year,
                        and does not roll over. */}
                    {!perChildEntitlement && (
                        <TextField
                            label="Max carryover (days)"
                            type="number"
                            value={maxCarryoverDays}
                            onChange={(e) => setMaxCarryoverDays(
                                e.target.value === '' ? '' : Math.max(0, Number(e.target.value)))}
                            inputProps={{ min: 0, max: defaultAllowance }}
                            sx={{ width: 220 }}
                            helperText={`Unused days above this expire at year end. 0 = none carry over, blank = no cap. At most the ${defaultAllowance}-day allowance.`}
                        />
                    )}

                    {/* Per-child entitlement: a separate ledger, not a per-employee
                        allowance. There is no toggle, because this is not a setting —
                        it is what Maternity and Paternity Leave are. Every other type
                        gets no section at all rather than a switch it must never turn
                        on: the ledger is keyed by the child a request names, which
                        only means anything for the leave a birth grants. The server
                        refuses a per-child entitlement on any other type. */}
                    {perChildEntitlement && (
                        <Box sx={{ fontSize: 13, fontWeight: 600, color: 'text.secondary' }}>
                            Per-child entitlement
                        </Box>
                    )}

                    {/* The lifetime total, by birth order. Three fields rather than
                        one because the policy can differ by which child it is —
                        22 / 22 / 26 weeks for maternity leave — and one "per child"
                        figure could not say so. The yearly cap below is bounded by
                        the smallest of the three, matching the server. */}
                    {perChildEntitlement && (
                        <Box sx={{ fontSize: 12, color: 'text.secondary', mt: -1 }}>
                            Total per child, by birth order
                        </Box>
                    )}

                    {perChildEntitlement && (
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                            <TextField
                                label="1st child"
                                type="number"
                                value={perChildTotalWeeks}
                                onChange={(e) => setPerChildTotalWeeks(Math.max(1, Number(e.target.value)))}
                                inputProps={{ min: 1, max: 260 }}
                                slotProps={{ input: { endAdornment: <InputAdornment position="end">weeks</InputAdornment> } }}
                                helperText={`${perChildTotalWeeks * 5} business days`}
                                fullWidth
                            />
                            <TextField
                                label="2nd child"
                                type="number"
                                value={perChildTotalWeeksSecondChild}
                                onChange={(e) => setPerChildTotalWeeksSecondChild(Math.max(1, Number(e.target.value)))}
                                inputProps={{ min: 1, max: 260 }}
                                slotProps={{ input: { endAdornment: <InputAdornment position="end">weeks</InputAdornment> } }}
                                helperText={`${perChildTotalWeeksSecondChild * 5} business days`}
                                fullWidth
                            />
                            <TextField
                                label="3rd child onwards"
                                type="number"
                                value={perChildTotalWeeksThirdChildOnwards}
                                onChange={(e) => setPerChildTotalWeeksThirdChildOnwards(Math.max(1, Number(e.target.value)))}
                                inputProps={{ min: 1, max: 260 }}
                                slotProps={{ input: { endAdornment: <InputAdornment position="end">weeks</InputAdornment> } }}
                                helperText={`${perChildTotalWeeksThirdChildOnwards * 5} business days`}
                                fullWidth
                            />
                        </Stack>
                    )}

                    {perChildEntitlement && (
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                            <TextField
                                label="Max per year, per child"
                                type="number"
                                value={perChildWeeksPerYear}
                                onChange={(e) => setPerChildWeeksPerYear(Math.max(1, Number(e.target.value)))}
                                inputProps={{ min: 1, max: Math.min(52, smallestPerChildTotal) }}
                                slotProps={{ input: { endAdornment: <InputAdornment position="end">weeks</InputAdornment> } }}
                                helperText={`${perChildWeeksPerYear * 5} business days`}
                                fullWidth
                            />
                            <TextField
                                label="Eligible until age"
                                type="number"
                                value={childEligibleUntilAge}
                                onChange={(e) => setChildEligibleUntilAge(Math.max(1, Number(e.target.value)))}
                                inputProps={{ min: 1, max: 30 }}
                                slotProps={{ input: { endAdornment: <InputAdornment position="end">years</InputAdornment> } }}
                                fullWidth
                            />
                        </Stack>
                    )}

                    <TextField
                        label="Accrual notes"
                        value={accrualNotes}
                        onChange={(e) => setAccrualNotes(e.target.value)}
                        fullWidth
                        inputProps={{ maxLength: 250 }}
                        helperText="e.g. Resets 1 Jan · No carryover"
                    />

                    {/* Rules */}
                    <Stack direction="row" spacing={2}>
                        <TextField
                            label="Min notice (days)"
                            type="number"
                            value={minNoticeDays}
                            onChange={(e) => setMinNoticeDays(Number(e.target.value))}
                            inputProps={{ min: 0, max: 365 }}
                            fullWidth
                        />
                        <TextField
                            label="Max consecutive (days)"
                            type="number"
                            value={maxConsecutiveDays}
                            onChange={(e) => setMaxConsecutiveDays(Number(e.target.value))}
                            inputProps={{ min: 0, max: 365 }}
                            fullWidth
                            helperText="0 = no maximum"
                        />
                    </Stack>

                    {/* Enforced by MinimumServiceRule on the server and mirrored by
                        lib/leave-limits.ts: the type is hidden from an employee until
                        their start date is this many months behind today. */}
                    <TextField
                        label="Min service (months)"
                        type="number"
                        value={minServiceMonths}
                        onChange={(e) => setMinServiceMonths(Number(e.target.value))}
                        inputProps={{ min: 0, max: 120 }}
                        fullWidth
                        helperText="0 = no minimum · counted from the employee's start date to the day they request"
                    />

                    <TextField
                        select
                        label="Attachment policy"
                        value={attachmentPolicy}
                        onChange={(e) => setAttachmentPolicy(e.target.value as AttachmentPolicy)}
                        fullWidth
                    >
                        <MenuItem value="None">No attachment needed</MenuItem>
                        <MenuItem value="Optional">Attachment encouraged</MenuItem>
                        <MenuItem value="Required">Document required before approval</MenuItem>
                    </TextField>

                    {/* Toggles */}
                    <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                        <FormControlLabel
                            control={<Switch checked={paid} onChange={(e) => setPaid(e.target.checked)} />}
                            label="Paid leave"
                        />
                        {/* Two stages, mirrored from ApprovalStageRule: Manager on files
                            the request Pending for the department's manager (or HR standing
                            in); HR on needs an HR Administrator's sign-off — after the
                            manager's when both are on, straight away when Manager is off.
                            Neither: approved on filing. */}
                        <FormControlLabel
                            control={<Switch checked={requiresManagerApproval} onChange={(e) => setRequiresManagerApproval(e.target.checked)} />}
                            label="Requires approval from Manager"
                        />
                        <FormControlLabel
                            control={<Switch checked={requiresHrApproval} onChange={(e) => setRequiresHrApproval(e.target.checked)} />}
                            label="Requires approval from HR"
                        />
                        <Box>
                            <FormControlLabel
                                control={
                                    <Switch
                                        checked={affectsBalance}
                                        onChange={(e) => setAffectsBalance(e.target.checked)}
                                        disabled={perChildEntitlement}
                                    />
                                }
                                label="Affects leave balance"
                            />
                            {perChildEntitlement && (
                                <Box sx={{ fontSize: 11, color: 'text.secondary', ml: '32px', mt: '-4px' }}>
                                    A per-child type keeps its own ledger and can't also affect the pooled balance.
                                </Box>
                            )}
                        </Box>
                        {!perChildEntitlement && (
                            <Box>
                                <FormControlLabel
                                    control={<Switch checked={proRateFirstYear} onChange={(e) => setProRateFirstYear(e.target.checked)} />}
                                    label="Pro-rate the first year"
                                />
                                <Box sx={{ fontSize: 11, color: 'text.secondary', ml: '32px', mt: '-4px' }}>
                                    A mid-year joiner gets remaining months ÷ 12 of the allowance, rounded up to the next half day.
                                </Box>
                            </Box>
                        )}
                        <FormControlLabel
                            control={<Switch checked={halfDayAllowed} onChange={(e) => setHalfDayAllowed(e.target.checked)} />}
                            label="Half-day allowed"
                        />
                        <FormControlLabel
                            control={<Switch checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />}
                            label="Active"
                        />
                    </Box>

                    {/* Who it is offered to. Enforced: a request from the other gender
                        is refused by the API, and the leave forms hide the card. */}
                    <FormControl disabled={availabilityLocked}>
                        <FormLabel id="leave-type-available-to" sx={{ fontSize: 13 }}>Available to</FormLabel>
                        <RadioGroup
                            row
                            aria-labelledby="leave-type-available-to"
                            value={availableTo}
                            onChange={(e) => setAvailableTo(e.target.value as GenderAvailability)}
                        >
                            <FormControlLabel value="Both" control={<Radio size="small" />} label="Both" />
                            <FormControlLabel value="Male" control={<Radio size="small" />} label="Male" />
                            <FormControlLabel value="Female" control={<Radio size="small" />} label="Female" />
                        </RadioGroup>
                        <FormHelperText sx={{ ml: 0 }}>
                            {availabilityLocked
                                ? 'Built-in leave type — who it is available to cannot be changed.'
                                : 'Employees of the other gender are not offered this type.'}
                        </FormHelperText>
                    </FormControl>

                    {props.error != null && (
                        <Alert severity="error">{getErrorMessage(props.error)}</Alert>
                    )}
                </Stack>
            </AppDialogContent>
            <AppDialogActions>
                <Button variant="outlined" sx={cancelBtnSx} onClick={props.onClose} disabled={props.isPending}>Cancel</Button>
                <Button
                    variant="contained"
                    sx={saveBtnSx}
                    disabled={props.isPending || !name.trim()}
                    onClick={submit}
                >
                    Save
                </Button>
            </AppDialogActions>
        </AppDialog>
    )
}

export default LeaveTypesPanel
