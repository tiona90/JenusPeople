import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SweetAlert, StatCard, StatGrid, AppDialog, AppDialogTitle, AppDialogContent, AppDialogActions, cancelBtnSx, saveBtnSx } from '../ui'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import FormControlLabel from '@mui/material/FormControlLabel'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import AddRoundedIcon from '@mui/icons-material/AddRounded'
import ApartmentRoundedIcon from '@mui/icons-material/ApartmentRounded'
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded'
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded'
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded'
import EditRoundedIcon from '@mui/icons-material/EditRounded'
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded'
import PeopleAltRoundedIcon from '@mui/icons-material/PeopleAltRounded'
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded'
import SearchRoundedIcon from '@mui/icons-material/SearchRounded'
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded'
import {
    createDepartment,
    deleteDepartment,
    getAdminUsers,
    getDepartments,
    getEmployeeProfiles,
    updateDepartment,
    type UpsertDepartmentRequest,
} from '../../lib/api'
import { useStore } from '../../lib/mobx'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import type { AdminUser, Department, EmployeeProfile } from '../../lib/types'
import { softBg } from '../../lib/theme-tokens'
import { formatStampBy } from '../../lib/format-stamp'


const DEPT_GRADIENTS = [
    'linear-gradient(135deg, #4F8EF7 0%, #3A7AE4 100%)',  // blue
    'linear-gradient(135deg, #22C47A 0%, #16A05E 100%)',  // green
    'linear-gradient(135deg, #F59E0B 0%, #D97706 100%)',  // amber
    'linear-gradient(135deg, #8B5CF6 0%, #7C3AED 100%)',  // purple
    'linear-gradient(135deg, #EC4899 0%, #DB2777 100%)',  // pink
    'linear-gradient(135deg, #06B6D4 0%, #0891B2 100%)',  // cyan
    'linear-gradient(135deg, #FF4D4F 0%, #DC2626 100%)',  // red
    'linear-gradient(135deg, #84CC16 0%, #65A30D 100%)',  // lime
]

type StatusFilter = 'all' | 'active' | 'attention' | 'unconfigured' | 'inactive'

/**
 * How a department reads on the card. "Active" means the entity's `isActive` flag and
 * nothing else, which is what the dashboard counts as "N active" — the two must agree.
 * Within the active ones, `attention` is for a department in use that has a problem,
 * and `unconfigured` for one nobody has set up yet: no members, no manager. An empty
 * shell is not a fault, so it does not get flagged like one.
 */
type DeptStatus = 'inactive' | 'attention' | 'unconfigured' | 'ok'

/* ─── helpers ───────────────────────────────────────────────────────────── */

function initials(name: string) {
    const parts = (name ?? '').trim().split(/\s+/)
    return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?'
}

function avatarBg(seed: string) {
    const palette = ['primary.main', 'success.main', 'warning.main', 'secondary.main', '#EC4899', '#06B6D4', '#84CC16', 'error.main']
    let hash = 0
    for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0
    return palette[Math.abs(hash) % palette.length]
}

function gradientForDept(id: number) {
    return DEPT_GRADIENTS[id % DEPT_GRADIENTS.length]
}

interface DerivedDept {
    dept: Department
    headcount: number
    managerName: string | null
    managerInitials: string | null
    managerBg: string
    members: { id: string; name: string }[]
    status: DeptStatus
    gradient: string
}

function getErrorMessage(error: unknown) {
    return getApiErrorMessage(error, 'Something went wrong. Please try again.')
}

/* ════════════════════════════════════════════════════════════════════════ */

function DepartmentsPanel() {
    const { uiStore } = useStore()
    const queryClient = useQueryClient()

    const [createOpen, setCreateOpen] = useState(false)
    const [editDept, setEditDept] = useState<Department | null>(null)
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
    const [searchText, setSearchText] = useState('')

    const { data: departments = [], isLoading, isError, error } = useQuery({ queryKey: ['departments'], queryFn: getDepartments })
    const { data: profiles = [] } = useQuery({ queryKey: ['employeeProfiles'], queryFn: getEmployeeProfiles })
    const { data: adminUsers = [] } = useQuery({ queryKey: ['adminUsers'], queryFn: getAdminUsers })
    const managerUserIds = useMemo(
        () => new Set(adminUsers.filter((u) => u.roles.includes('Manager')).map((u) => u.id)),
        [adminUsers]
    )
    const userById = useMemo(() => new Map(adminUsers.map((u) => [u.id, u])), [adminUsers])
    /* A System Administrator has no department, so they belong to none of these groups — every
       headcount and team strip on this page
       is derived from this map. Skipped explicitly: grouping them under a null key
       would work by accident, since nothing looks that key up, but it reads as
       though a department-less profile were filed somewhere. */
    const profilesByDept = useMemo(() => {
        const map = new Map<number, EmployeeProfile[]>()
        for (const p of profiles) {
            if (p.departmentId === null) continue
            const arr = map.get(p.departmentId) ?? []
            arr.push(p); map.set(p.departmentId, arr)
        }
        return map
    }, [profiles])

    const derivedAll: DerivedDept[] = useMemo(() => {
        return departments.map((dept) => {
            const deptProfiles = profilesByDept.get(dept.id) ?? []
            const headcount = deptProfiles.length
            const managers = deptProfiles
                .filter((p) => managerUserIds.has(p.userId))
                .map((p) => userById.get(p.userId))
                .filter((u): u is AdminUser => !!u)
            const manager = managers[0] ?? null
            const managerName = manager?.displayName || manager?.email || null

            // A vacant manager post only matters once there are people whose approvals
            // fall through to System Administrator; with nobody in the department there is nothing to
            // approve, so an empty unmanaged department is unconfigured, not broken.
            // Attendance, leave and timesheets play no part: this page is the System
            // Administrator's, who configures the workspace — those are Leave & Time.
            const managerVacant = !managerName && headcount > 0
            const status: DeptStatus = !dept.isActive ? 'inactive'
                : headcount === 0 && !managerName ? 'unconfigured'
                : managerVacant ? 'attention'
                : 'ok'

            return {
                dept,
                headcount,
                managerName,
                managerInitials: manager ? initials(manager.displayName || manager.email) : null,
                managerBg: manager ? avatarBg(manager.displayName || manager.email) : 'text.disabled',
                members: deptProfiles.map((p) => ({ id: p.userId, name: p.displayName ?? '?' })),
                status,
                gradient: gradientForDept(dept.id),
            }
        })
    }, [departments, profilesByDept, managerUserIds, userById])

    const filtered = useMemo(() => {
        let out = derivedAll
        if (statusFilter === 'active') out = out.filter((d) => d.dept.isActive)
        else if (statusFilter === 'attention') out = out.filter((d) => d.status === 'attention')
        else if (statusFilter === 'unconfigured') out = out.filter((d) => d.status === 'unconfigured')
        else if (statusFilter === 'inactive') out = out.filter((d) => !d.dept.isActive)

        if (searchText.trim()) {
            const q = searchText.trim().toLowerCase()
            out = out.filter((d) =>
                d.dept.name.toLowerCase().includes(q) || d.dept.code.toLowerCase().includes(q)
            )
        }
        return out.sort((a, b) => a.dept.name.localeCompare(b.dept.name))
    }, [derivedAll, statusFilter, searchText])

    /* Aggregate stats */
    const totalHeadcount = derivedAll.reduce((s, d) => s + d.headcount, 0)
    /* The buckets the status filter offers, counted once so the cards and the filter
       cannot drift apart. `active` is the isActive flag, matching the dashboard's
       "N active"; attention and unconfigured are subsets of it. */
    const activeCount = derivedAll.filter((d) => d.dept.isActive).length
    const inactiveCount = derivedAll.length - activeCount
    const needAttentionCount = derivedAll.filter((d) => d.status === 'attention').length
    const unconfiguredCount = derivedAll.filter((d) => d.status === 'unconfigured').length

    /* Mutations */
    const createMutation = useMutation({
        mutationFn: createDepartment,
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['departments'] })
            setCreateOpen(false)
        },
    })
    const updateMutation = useMutation({
        mutationFn: ({ id, payload }: { id: number; payload: UpsertDepartmentRequest }) =>
            updateDepartment(id, payload),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['departments'] })
            setEditDept(null)
        },
    })
    const deleteMutation = useMutation({
        mutationFn: deleteDepartment,
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['departments'] }),
    })

    // A department with people in it cannot be deleted (the API answers 409),
    // so say that up front instead of offering a delete that is going to fail.
    // The server is still the authority — it also blocks on an assigned manager
    // even when headcount is 0 — so its refusal is surfaced in the dialog the
    // admin is already looking at, not only in the banner at the top of a
    // scrolled page.
    async function confirmDelete(dept: Department, headcount: number) {
        if (headcount > 0) {
            await SweetAlert.fire({
                title: `Cannot delete "${dept.name}"`,
                text: `${headcount} ${headcount === 1 ? 'person is' : 'people are'} still assigned to this department. `
                    + 'Reassign them to another department first.',
                icon: 'info',
                confirmButtonText: 'Got it',
            })
            return
        }

        const result = await SweetAlert.fire({
            title: `Delete "${dept.name}"?`,
            text: 'This cannot be undone.',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Yes, delete',
            cancelButtonText: 'Cancel',
            confirmButtonColor: '#EF4444',
            reverseButtons: true,
        })
        if (!result.isConfirmed) return

        try {
            await deleteMutation.mutateAsync(dept.id)
        } catch (err) {
            await SweetAlert.fire({
                title: 'Cannot delete department',
                text: getErrorMessage(err),
                icon: 'error',
                confirmButtonText: 'Close',
            })
        }
    }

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

            {/* Stats */}
            <StatGrid columns={3}>
                <StatCard icon={<ApartmentRoundedIcon />} tone="primary"
                          label="Departments" value={String(departments.length)}
                          sub={`${activeCount} active · ${inactiveCount} inactive`} />
                <StatCard icon={<GroupsRoundedIcon />} tone="info"
                          label="Total headcount" value={String(totalHeadcount)}
                          sub={`${departments.length > 0 ? Math.round(totalHeadcount / departments.length) : 0} per dept`} />
                <StatCard icon={needAttentionCount > 0 ? <WarningAmberRoundedIcon /> : <CheckCircleRoundedIcon />}
                          tone={needAttentionCount > 0 ? 'warning' : 'success'}
                          label="Need attention" value={String(needAttentionCount)}
                          sub={[
                              needAttentionCount === 0
                                  ? 'all departments OK'
                                  : `department${needAttentionCount === 1 ? '' : 's'} flagged`,
                              unconfiguredCount > 0 ? `${unconfiguredCount} not set up yet` : null,
                          ].filter(Boolean).join(' · ')} />
            </StatGrid>

            {/* Toolbar */}
            <Box sx={{
                bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '12px',
                p: '10px 12px', display: 'flex', gap: '10px', flexWrap: 'wrap',
                alignItems: 'center', mb: '16px',
            }}>
                <Box sx={{ position: 'relative', flex: 1, minWidth: 200 }}>
                    <SearchRoundedIcon sx={{
                        position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)',
                        fontSize: 18, color: 'text.disabled', pointerEvents: 'none',
                    }} />
                    <Box
                        component="input"
                        type="search"
                        placeholder="Search departments…"
                        value={searchText}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchText(e.target.value)}
                        sx={{
                            width: '100%', p: '8px 10px', pl: '34px', fontSize: 13, fontFamily: 'inherit',
                            border: '1px solid', borderColor: 'divider', borderRadius: '8px', outline: 'none',
                            bgcolor: 'background.default', color: 'text.primary',
                            transition: 'border-color 0.15s, box-shadow 0.15s',
                            '&::placeholder': { color: 'text.disabled' },
                            '&:focus': {
                                borderColor: 'primary.main',
                                boxShadow: (theme) => `0 0 0 3px ${theme.palette.primary.main}26`,
                            },
                        }}
                    />
                </Box>
                <SelectFilter value={statusFilter} onChange={(v) => setStatusFilter(v as StatusFilter)} options={[
                    { value: 'all', label: `All statuses (${derivedAll.length})` },
                    { value: 'active', label: `Active (${activeCount})` },
                    { value: 'attention', label: `Needs attention (${needAttentionCount})` },
                    { value: 'unconfigured', label: `Not set up yet (${unconfiguredCount})` },
                    { value: 'inactive', label: `Inactive (${inactiveCount})` },
                ]} />
                <Box
                    component="button"
                    onClick={() => setCreateOpen(true)}
                    sx={{
                        bgcolor: 'primary.main', color: '#fff', border: 'none', borderRadius: '8px',
                        pl: '10px', pr: '14px', py: '8px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
                        fontFamily: 'inherit', whiteSpace: 'nowrap',
                        display: 'inline-flex', alignItems: 'center', gap: '4px',
                        transition: 'background-color 0.15s',
                        '&:hover': { bgcolor: 'primary.dark' },
                    }}
                >
                    <AddRoundedIcon sx={{ fontSize: 18 }} />
                    New department
                </Box>
            </Box>

            {/* Content */}
            {filtered.length === 0 ? (
                <Box sx={{
                    bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px',
                    py: 6, textAlign: 'center', color: 'text.secondary', fontSize: 13,
                }}>
                    No departments match the current filters.
                </Box>
            ) : (
                <Box sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: 'repeat(3, 1fr)' },
                    gap: '16px',
                }}>
                    {filtered.map((d) => (
                        <DepartmentCard
                            key={d.dept.id}
                            derived={d}
                            onEdit={() => setEditDept(d.dept)}
                            onDelete={() => void confirmDelete(d.dept, d.headcount)}
                            onViewTeam={() => uiStore.navigateToAdminSection('users')}
                        />
                    ))}
                    <AddCard onClick={() => setCreateOpen(true)} />
                </Box>
            )}

            <DepartmentFormDialog
                key={createOpen ? 'dept-create-open' : 'dept-create-closed'}
                open={createOpen}
                title="New Department"
                isPending={createMutation.isPending}
                error={createMutation.error}
                onClose={() => setCreateOpen(false)}
                onSubmit={(payload) => createMutation.mutate(payload)}
            />
            <DepartmentFormDialog
                key={editDept ? `dept-edit-${editDept.id}` : 'dept-edit-none'}
                open={!!editDept}
                title="Edit Department"
                initial={editDept ?? undefined}
                isPending={updateMutation.isPending}
                error={updateMutation.error}
                onClose={() => setEditDept(null)}
                onSubmit={(payload) => editDept && updateMutation.mutate({ id: editDept.id, payload })}
            />
        </Box>
    )
}

/* ════════════════════════════════════════════════════════════════════════ */
/* Card                                                                     */
/* ════════════════════════════════════════════════════════════════════════ */

function DepartmentCard({ derived, onEdit, onDelete, onViewTeam }: {
    derived: DerivedDept
    onEdit: () => void
    onDelete: () => void
    onViewTeam: () => void
}) {
    const { dept, headcount, managerName, managerInitials, managerBg } = derived

    const visibleMembers = derived.members.slice(0, 6)
    const remaining = derived.headcount - visibleMembers.length

    const needsAttention = derived.status === 'attention'
    const showStatusPill = derived.status === 'inactive' ? 'Inactive'
        : needsAttention ? 'Needs attention'
        : derived.status === 'unconfigured' ? 'Not set up yet'
        : 'Active'

    return (
        <Box data-testid="dept-card" sx={{
            bgcolor: 'background.paper', border: '1px solid',
            borderColor: needsAttention ? 'warning.main' : 'divider',
            borderRadius: '14px', overflow: 'hidden',
            display: 'flex', flexDirection: 'column',
            transition: 'box-shadow 0.18s, transform 0.18s',
            '&:hover': { boxShadow: 4, transform: 'translateY(-2px)' },
        }}>
            {/* Header */}
            <Box sx={{
                ...(dept.isActive ? { background: derived.gradient } : { bgcolor: 'text.disabled' }),
                color: '#fff', p: '16px 18px 18px',
                position: 'relative', overflow: 'hidden',
                '&::before': {
                    content: '""', position: 'absolute', right: -28, top: -36,
                    width: 130, height: 130, borderRadius: '50%',
                    bgcolor: 'rgba(255,255,255,0.12)',
                },
            }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', position: 'relative', zIndex: 1 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                        <Box component="span" sx={{
                            bgcolor: 'rgba(255,255,255,0.25)', px: '8px', py: '3px', borderRadius: '6px',
                            fontSize: 10, fontWeight: 700, letterSpacing: '0.06em',
                        }}>{dept.code}</Box>
                        <Box component="span" sx={{
                            display: 'inline-flex', alignItems: 'center', gap: '5px',
                            px: '9px', py: '3px', borderRadius: '999px',
                            fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap',
                            ...(needsAttention
                                ? { bgcolor: '#fff', color: '#B45309' }
                                : { bgcolor: 'rgba(255,255,255,0.22)', color: '#fff' }),
                        }}>{showStatusPill}</Box>
                    </Box>
                    <Box sx={{ display: 'flex', gap: '6px' }}>
                        <IconBtn title="Edit" onClick={onEdit}><EditRoundedIcon sx={{ fontSize: 16 }} /></IconBtn>
                        <IconBtn title="Delete" onClick={onDelete} danger><DeleteOutlineRoundedIcon sx={{ fontSize: 17 }} /></IconBtn>
                    </Box>
                </Box>
                <Box data-testid="dept-name" sx={{
                    position: 'relative', zIndex: 1, mt: '14px',
                    fontSize: 19, fontWeight: 700, lineHeight: 1.2, letterSpacing: '-0.01em',
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>{dept.name}</Box>
            </Box>

            {/* Body */}
            <Box sx={{ p: '16px 18px', display: 'flex', flexDirection: 'column', gap: '18px', flex: 1 }}>
                {/* Manager */}
                {managerName ? (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <Box sx={{
                            width: 40, height: 40, borderRadius: '50%', flexShrink: 0,
                            bgcolor: managerBg, color: '#fff',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: 13, fontWeight: 600,
                        }}>{managerInitials}</Box>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Box sx={{ fontSize: 10, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600 }}>
                                Department manager
                            </Box>
                            <Box sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {managerName}
                            </Box>
                        </Box>
                    </Box>
                ) : (
                    <Box sx={{
                        display: 'flex', alignItems: 'center', gap: '12px',
                        p: '10px 12px', bgcolor: softBg('warning'),
                        border: '1px dashed', borderColor: 'warning.main', borderRadius: '10px',
                    }}>
                        <WarningAmberRoundedIcon sx={{ fontSize: 22, color: 'warning.main', flexShrink: 0 }} />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Box sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary' }}>No manager assigned</Box>
                            <Box sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.35 }}>Approvals are routed to System Administrator</Box>
                        </Box>
                    </Box>
                )}

                {/* Team members */}
                <Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mb: '10px' }}>
                        <Box sx={{ fontSize: 11, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600 }}>
                            Team members
                        </Box>
                        <Box sx={{ fontSize: 14, fontWeight: 700, color: 'text.primary' }}>
                            {headcount}
                            <Box component="span" sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 500, ml: '4px' }}>
                                {headcount === 1 ? 'person' : 'people'}
                            </Box>
                        </Box>
                    </Box>
                    {visibleMembers.length === 0 ? (
                        <Box sx={{
                            display: 'flex', alignItems: 'center', gap: '8px',
                            px: '12px', py: '9px', borderRadius: '10px',
                            border: '1px dashed', borderColor: 'divider',
                            fontSize: 12, color: 'text.disabled',
                        }}>
                            <PersonOutlineRoundedIcon sx={{ fontSize: 16 }} />
                            No members yet
                        </Box>
                    ) : (
                        <Box sx={{ display: 'flex' }}>
                            {visibleMembers.map((m) => (
                                <Box
                                    key={m.id}
                                    title={m.name}
                                    sx={{
                                        width: 32, height: 32, borderRadius: '50%',
                                        bgcolor: avatarBg(m.name), color: '#fff',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        fontSize: 11, fontWeight: 600,
                                        border: '2px solid', borderColor: 'background.paper',
                                        marginLeft: '-8px', '&:first-of-type': { marginLeft: 0 },
                                    }}
                                >{initials(m.name)}</Box>
                            ))}
                            {remaining > 0 && (
                                <Box sx={{
                                    width: 32, height: 32, borderRadius: '50%',
                                    bgcolor: 'action.selected', color: 'text.secondary',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    fontSize: 11, fontWeight: 600,
                                    border: '2px solid', borderColor: 'background.paper', marginLeft: '-8px',
                                }}>+{remaining}</Box>
                            )}
                        </Box>
                    )}
                </Box>
            </Box>

            {/* Audit trail */}
            <Box data-testid="dept-audit" sx={{
                px: '18px', py: '10px', borderTop: '1px solid', borderColor: 'divider',
                display: 'flex', flexDirection: 'column', gap: '3px',
                fontSize: 11.5, color: 'text.secondary',
            }}>
                <AuditLine label="Created" at={dept.createdAt} by={dept.createdByName} />
                <AuditLine label="Updated" at={dept.updatedAt} by={dept.updatedByName} />
            </Box>

            {/* Footer */}
            <Box
                component="button"
                onClick={onViewTeam}
                sx={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                    width: '100%', py: '12px', border: 'none', borderTop: '1px solid', borderColor: 'divider',
                    bgcolor: 'transparent', color: 'text.secondary',
                    fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
                    transition: 'background-color 0.15s, color 0.15s',
                    '&:hover': { bgcolor: softBg('primary'), color: 'primary.main' },
                }}
            >
                <PeopleAltRoundedIcon sx={{ fontSize: 17 }} />
                View team
                <ArrowForwardRoundedIcon sx={{ fontSize: 16 }} />
            </Box>
        </Box>
    )
}

function AuditLine({ label, at, by }: { label: string; at?: string | null; by?: string | null }) {
    return (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <Box component="span" sx={{ fontWeight: 600 }}>{label}</Box>
            <Box component="span" sx={{ textAlign: 'right', color: at ? 'text.primary' : 'text.disabled' }}>
                {formatStampBy(at, by, 'Never')}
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
                bgcolor: 'transparent', border: '2px dashed', borderColor: 'divider',
                borderRadius: '14px', p: '24px', minHeight: 220,
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
                cursor: 'pointer', fontFamily: 'inherit', textAlign: 'center',
                color: 'text.secondary',
                transition: 'border-color 0.15s, background-color 0.15s, color 0.15s',
                '&:hover': { borderColor: 'primary.main', color: 'primary.main', bgcolor: softBg('primary') },
            }}
        >
            <Box sx={{
                width: 48, height: 48, borderRadius: '50%', mb: '10px',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                bgcolor: softBg('primary'), color: 'primary.main',
            }}>
                <AddRoundedIcon sx={{ fontSize: 26 }} />
            </Box>
            <Box sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary' }}>Create a new department</Box>
            <Box sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5, maxWidth: 220 }}>
                Set up the structure, assign a manager and onboard the team
            </Box>
        </Box>
    )
}

/* ════════════════════════════════════════════════════════════════════════ */
/* Small UI bits                                                             */
/* ════════════════════════════════════════════════════════════════════════ */

function IconBtn({ title, onClick, danger, children }: {
    title: string; onClick: () => void; danger?: boolean; children: React.ReactNode
}) {
    return (
        <Box
            component="button"
            title={title}
            aria-label={title}
            onClick={(e: React.MouseEvent) => { e.stopPropagation(); onClick() }}
            sx={{
                width: 30, height: 30, borderRadius: '8px',
                bgcolor: 'rgba(255,255,255,0.2)', border: 'none', color: '#fff',
                cursor: 'pointer', fontFamily: 'inherit',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: 'background-color 0.15s',
                '&:hover': { bgcolor: danger ? 'rgba(220, 38, 38, 0.75)' : 'rgba(255,255,255,0.35)' },
            }}
        >
            {children}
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
                fontSize: 13, fontFamily: 'inherit', p: '8px 10px',
                border: '1px solid', borderColor: 'divider', borderRadius: '8px',
                color: 'text.primary', bgcolor: 'background.default', outline: 'none', cursor: 'pointer',
                '&:focus': { borderColor: 'primary.main' },
            }}
        >
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Box>
    )
}

/* ════════════════════════════════════════════════════════════════════════ */
/* Dialog                                                                    */
/* ════════════════════════════════════════════════════════════════════════ */

function DepartmentFormDialog(props: {
    open: boolean
    title: string
    initial?: Department
    isPending: boolean
    error: Error | null
    onClose: () => void
    onSubmit: (payload: UpsertDepartmentRequest) => void
}) {
    const i = props.initial
    const [name, setName] = useState(i?.name ?? '')
    const [code, setCode] = useState(i?.code ?? '')
    const [isActive, setIsActive] = useState(i?.isActive ?? true)

    return (
        <AppDialog open={props.open} onClose={props.onClose} maxWidth="xs">
            <AppDialogTitle>{props.title}</AppDialogTitle>
            <AppDialogContent>
                <Stack spacing={2}>
                    <TextField
                        label="Name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        fullWidth
                        required
                    />
                    <TextField
                        label="Code"
                        value={code}
                        onChange={(e) => setCode(e.target.value.toUpperCase())}
                        fullWidth
                        required
                        inputProps={{ maxLength: 10 }}
                        helperText="Short uppercase code e.g. ENG, HR"
                    />
                    <FormControlLabel
                        control={<Switch checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />}
                        label="Active"
                    />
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
                    disabled={props.isPending || !name.trim() || !code.trim()}
                    onClick={() => props.onSubmit({ name: name.trim(), code: code.trim(), isActive })}
                >
                    Save
                </Button>
            </AppDialogActions>
        </AppDialog>
    )
}

export default DepartmentsPanel
