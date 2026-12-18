import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import {
    AuditTrail,
    AppDialog,
    AppDialogActions,
    AppDialogContent,
    AppDialogTitle,
    cancelBtnSx,
    saveBtnSx,
    SweetAlert, StatCard, StatGrid,
} from '../ui'
import {
    createProject,
    deleteProject,
    getDepartments,
    getProjectActivityTypes,
    getProjectComponents,
    getProjects,
    getProjectTypes,
    updateProject,
} from '../../lib/api'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import { softBg } from '../../lib/theme-tokens'
import { SelectFilter } from '../ui/CardKit'
import type {
    Department,
    Project,
    ProjectActivityType,
    ProjectComponent,
    ProjectStatus,
    ProjectType,
    UpsertProjectRequest,
} from '../../lib/types'
import FolderRoundedIcon from '@mui/icons-material/FolderRounded'
import PauseCircleRoundedIcon from '@mui/icons-material/PauseCircleRounded'
import ArchiveRoundedIcon from '@mui/icons-material/ArchiveRounded'
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded'
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded'

/* ─── tokens ─────────────────────────────────────────────────────────────── */

const HEADER_GRADIENTS: Record<string, string> = {
    blue:    'linear-gradient(135deg, #DBEAFE 0%, #BFDBFE 100%)',
    green:   'linear-gradient(135deg, #DCFCE7 0%, #BBF7D0 100%)',
    pink:    'linear-gradient(135deg, #FCE7F3 0%, #FBCFE8 100%)',
    amber:   'linear-gradient(135deg, #FEF3C7 0%, #FDE68A 100%)',
    purple:  'linear-gradient(135deg, #EDE9FE 0%, #DDD6FE 100%)',
    red:     'linear-gradient(135deg, #FEE2E2 0%, #FECACA 100%)',
    orange:  'linear-gradient(135deg, #FFEDD5 0%, #FED7AA 100%)',
    cyan:    'linear-gradient(135deg, #CFFAFE 0%, #A5F3FC 100%)',
    default: 'linear-gradient(135deg, #F1F5F9 0%, #E2E8F0 100%)',
}

const COLOR_KEYS = ['blue', 'green', 'pink', 'amber', 'purple', 'red', 'orange', 'cyan', 'default']

// Projects were first coloured p1–p5 (a badge palette since retired). Rows that
// still hold one read as the theme beside it rather than all falling to grey.
const LEGACY_COLORS: Record<string, string> = {
    p1: 'blue', p2: 'green', p3: 'amber', p4: 'purple', p5: 'red',
}

const DEFAULT_ICON = '📁'

function themeKey(colorKey: string) {
    const key = LEGACY_COLORS[colorKey] ?? colorKey
    return key in HEADER_GRADIENTS ? key : 'default'
}

function gradientFor(colorKey: string) {
    return HEADER_GRADIENTS[themeKey(colorKey)]
}

type StatusFilter = 'all' | ProjectStatus
type DeptFilter = 'all' | number | 'cross'
/* ─── helpers ────────────────────────────────────────────────────────────── */

function getErrorMessage(error: unknown) {
    return getApiErrorMessage(error, 'Something went wrong. Please try again.')
}

/* ════════════════════════════════════════════════════════════════════════ */

function ProjectsPanel() {
    const queryClient = useQueryClient()

    const [createOpen, setCreateOpen] = useState(false)
    const [editProject, setEditProject] = useState<Project | null>(null)
    const [searchText, setSearchText] = useState('')
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
    const [deptFilter, setDeptFilter] = useState<DeptFilter>('all')

    const { data: projects = [], isLoading, isError, error } = useQuery({
        queryKey: ['projects'],
        queryFn: getProjects,
    })
    const { data: departments = [] } = useQuery({
        queryKey: ['departments'],
        queryFn: getDepartments,
    })
    const { data: activityTypes = [] } = useQuery({
        queryKey: ['projectActivityTypes'],
        queryFn: getProjectActivityTypes,
    })
    const { data: components = [] } = useQuery({
        queryKey: ['projectComponents'],
        queryFn: getProjectComponents,
    })
    const { data: projectTypes = [] } = useQuery({
        queryKey: ['projectTypes'],
        queryFn: getProjectTypes,
    })

    const filtered = useMemo(() => {
        let out = projects
        if (statusFilter !== 'all') out = out.filter((p) => p.status === statusFilter)
        // 'cross' now finds the projects nobody but an admin can see, which is
        // the only way to reach one saved before departments became required.
        if (deptFilter === 'cross') out = out.filter((p) => p.departments.length === 0)
        else if (deptFilter !== 'all') out = out.filter((p) => p.departments.some((d) => d.id === deptFilter))

        if (searchText.trim()) {
            const q = searchText.trim().toLowerCase()
            out = out.filter((p) =>
                p.name.toLowerCase().includes(q) ||
                p.code.toLowerCase().includes(q) ||
                (p.description ?? '').toLowerCase().includes(q)
            )
        }
        return [...out].sort((a, b) => a.name.localeCompare(b.name))
    }, [projects, statusFilter, deptFilter, searchText])

    /* Aggregate stats */
    const counts = useMemo(() => {
        const active = projects.filter((p) => p.status === 'Active').length
        const onHold = projects.filter((p) => p.status === 'OnHold').length
        const inactive = projects.filter((p) => p.status === 'Inactive').length
        const noDepartment = projects.filter((p) => p.departments.length === 0).length
        return { active, onHold, inactive, noDepartment }
    }, [projects])

    /* Mutations */
    const createMutation = useMutation({
        mutationFn: createProject,
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['projects'] })
            setCreateOpen(false)
        },
    })
    const updateMutation = useMutation({
        mutationFn: ({ id, payload }: { id: number; payload: UpsertProjectRequest }) =>
            updateProject(id, payload),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['projects'] })
            setEditProject(null)
        },
    })
    const deleteMutation = useMutation({
        mutationFn: deleteProject,
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['projects'] }),
    })

    // The endpoint upserts rather than patches, so the switch sends the whole
    // project back with only its status flipped: off is Inactive, on is Active.
    const toggleEnabled = (p: Project) => {
        const payload: UpsertProjectRequest = {
            name: p.name,
            code: p.code,
            description: p.description,
            isActive: p.status === 'Inactive',
            status: p.status === 'Inactive' ? 'Active' : 'Inactive',
            departmentIds: p.departments.map((d) => d.id),
            colorKey: themeKey(p.colorKey),
            icon: p.icon || DEFAULT_ICON,
            activityTypeIds: p.activities.map((a) => a.id),
            componentIds: p.components.map((c) => c.id),
            projectTypeIds: p.types.map((t) => t.id),
        }
        updateMutation.mutate({ id: p.id, payload })
    }

    if (isLoading) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress size={28} /></Box>
    }
    if (isError) {
        return <Box sx={{ p: 2 }}><Alert severity="error">{getErrorMessage(error)}</Alert></Box>
    }

    return (
        <Box>
            {updateMutation.isError && (
                <Alert severity="error" sx={{ mb: 2 }}>{getErrorMessage(updateMutation.error)}</Alert>
            )}
            {deleteMutation.isError && (
                <Alert severity="error" sx={{ mb: 2 }}>{getErrorMessage(deleteMutation.error)}</Alert>
            )}

            {/* Stats row */}
            <StatGrid columns={4}>
                <StatCard
                    icon={<FolderRoundedIcon />} tone="primary"
                    label="Active projects"
                    value={String(counts.active)}
                    sub={`of ${projects.length} total`}
                />
                <StatCard
                    icon={<PauseCircleRoundedIcon />} tone={counts.onHold > 0 ? 'warning' : 'neutral'}
                    label="On hold"
                    value={String(counts.onHold)}
                    sub="paused, still visible to their departments"
                />
                <StatCard
                    icon={<ArchiveRoundedIcon />} tone="neutral"
                    label="Archived"
                    value={String(counts.inactive)}
                    sub="inactive, hidden from timesheets"
                />
                <StatCard
                    icon={counts.noDepartment > 0 ? <WarningAmberRoundedIcon /> : <CheckCircleRoundedIcon />}
                    tone={counts.noDepartment > 0 ? 'warning' : 'success'}
                    label="No department"
                    value={String(counts.noDepartment)}
                    sub={counts.noDepartment === 0 ? 'every project is assigned' : 'only an administrator can see these'}
                />
            </StatGrid>

            {/* Toolbar */}
            <Box sx={{
                bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px',
                p: '10px 12px', display: 'flex', gap: '10px', flexWrap: 'wrap',
                alignItems: 'center', mb: '14px',
            }}>
                <Box sx={{ flex: 1, minWidth: 200, maxWidth: 320 }}>
                    <Box
                        component="input"
                        type="search"
                        placeholder="Search projects…"
                        value={searchText}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchText(e.target.value)}
                        sx={{
                            width: '100%', p: '7px 10px', fontSize: 13, fontFamily: 'inherit',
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
                        { value: 'all', label: `All statuses (${projects.length})` },
                        { value: 'Active', label: `Active (${counts.active})` },
                        { value: 'OnHold', label: `On Hold (${counts.onHold})` },
                        { value: 'Inactive', label: `Inactive (${counts.inactive})` },
                    ]}
                />
                <SelectFilter
                    value={String(deptFilter)}
                    onChange={(v) => setDeptFilter(v === 'all' ? 'all' : v === 'cross' ? 'cross' : Number(v))}
                    options={[
                        { value: 'all', label: 'All departments' },
                        ...departments.map((d) => ({ value: String(d.id), label: d.name })),
                        { value: 'cross', label: 'No department' },
                    ]}
                />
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
                    + New project
                </Box>
            </Box>

            {/* Grid */}
            {filtered.length === 0 ? (
                <Box sx={{
                    bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '10px',
                    py: 6, textAlign: 'center', color: 'text.secondary', fontSize: 13,
                }}>
                    No projects match the current filters.
                </Box>
            ) : (
                <Box sx={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
                    gap: '14px',
                }}>
                    {filtered.map((p) => (
                        <ProjectCard
                            key={p.id}
                            project={p}
                            onEdit={() => setEditProject(p)}
                            onToggle={() => toggleEnabled(p)}
                            onDelete={async () => {
                                const result = await SweetAlert.fire({
                                    title: `Delete "${p.name}"?`,
                                    text: 'This will fail if the project has any logged timesheet entries.',
                                    icon: 'warning',
                                    showCancelButton: true,
                                    confirmButtonText: 'Yes, delete',
                                    cancelButtonText: 'Cancel',
                                    confirmButtonColor: '#EF4444',
                                    reverseButtons: true,
                                })
                                if (result.isConfirmed) deleteMutation.mutate(p.id)
                            }}
                        />
                    ))}
                    <AddCard onClick={() => setCreateOpen(true)} />
                </Box>
            )}

            <ProjectFormDialog
                key={createOpen ? 'pr-create-open' : 'pr-create-closed'}
                open={createOpen}
                title="New Project"
                departments={departments}
                activityTypes={activityTypes}
                components={components}
                projectTypes={projectTypes}
                isPending={createMutation.isPending}
                error={createMutation.error}
                onClose={() => setCreateOpen(false)}
                onSubmit={(payload) => createMutation.mutate(payload)}
            />
            <ProjectFormDialog
                key={editProject ? `pr-edit-${editProject.id}` : 'pr-edit-none'}
                open={!!editProject}
                title="Edit Project"
                initial={editProject ?? undefined}
                departments={departments}
                activityTypes={activityTypes}
                components={components}
                projectTypes={projectTypes}
                isPending={updateMutation.isPending}
                error={updateMutation.error}
                onClose={() => setEditProject(null)}
                onSubmit={(payload) => editProject && updateMutation.mutate({ id: editProject.id, payload })}
            />
        </Box>
    )
}

/* ════════════════════════════════════════════════════════════════════════ */
/* Card                                                                     */
/* ════════════════════════════════════════════════════════════════════════ */

function ProjectCard({ project, onEdit, onToggle, onDelete }: {
    project: Project
    onEdit: () => void
    onToggle: () => void
    onDelete: () => void
}) {
    const p = project
    const isInactive = p.status === 'Inactive'
    const isEnabled = !isInactive

    return (
        <Box sx={{
            bgcolor: isInactive ? 'action.hover' : 'background.paper',
            border: '1px solid', borderColor: 'divider', borderRadius: '12px',
            overflow: 'hidden', transition: 'all 0.15s',
            display: 'flex', flexDirection: 'column',
            opacity: isInactive ? 0.7 : 1,
            '&:hover': { transform: 'translateY(-2px)' },
        }}>
            {/* Header */}
            <Box sx={{
                p: '18px 20px', borderBottom: '1px solid', borderBottomColor: 'divider',
                background: isInactive ? '#E5E7EB' : gradientFor(p.colorKey),
            }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                    <Box sx={{ minWidth: 0 }}>
                        <Box sx={{
                            fontSize: 32, lineHeight: 1, mb: '10px',
                            filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.1))',
                        }}>
                            {p.icon || DEFAULT_ICON}
                        </Box>
                        <Box sx={{ fontSize: 16, fontWeight: 700, color: 'text.primary', lineHeight: 1.3, overflowWrap: 'anywhere' }}>
                            {p.name}
                        </Box>
                        <Box sx={{ fontSize: 11, fontWeight: 600, color: 'text.secondary', letterSpacing: '0.04em', mt: '2px' }}>
                            {p.code}
                        </Box>
                        {p.description && (
                            <Box sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5, mt: '4px', maxWidth: '95%' }}>
                                {p.description}
                            </Box>
                        )}
                    </Box>
                    <Box sx={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                        <HeaderIconBtn title="Edit" onClick={onEdit}>✏️</HeaderIconBtn>
                        <HeaderIconBtn title="Delete" onClick={onDelete}>🗑</HeaderIconBtn>
                    </Box>
                </Box>
            </Box>

            {/* Toggle row */}
            <Box sx={{
                display: 'flex', alignItems: 'center', gap: '8px',
                p: '10px 20px', bgcolor: 'action.hover', borderBottom: '1px solid', borderBottomColor: 'divider',
            }}>
                <Switch
                    size="small"
                    checked={isEnabled}
                    onChange={onToggle}
                    slotProps={{ input: { 'aria-label': 'Enabled' } }}
                    sx={{
                        '& .MuiSwitch-switchBase.Mui-checked': { color: 'success.main' },
                        '& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track': { backgroundColor: 'success.main' },
                    }}
                />
                <Box sx={{ fontSize: 12, fontWeight: 500, color: 'text.primary' }}>
                    {isEnabled ? 'Enabled' : 'Disabled'}
                </Box>
                <Box sx={{ fontSize: 11, color: 'text.secondary' }}>
                    · {isEnabled ? (p.status === 'OnHold' ? 'on hold' : 'available in timesheets') : 'hidden from timesheets'}
                </Box>
            </Box>

            {/* Departments */}
            <Box sx={{ p: '12px 18px', borderBottom: '1px solid', borderBottomColor: 'divider' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mb: '8px' }}>
                    <Box sx={{ fontSize: 10, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600 }}>
                        {p.departments.length === 1 ? 'Department' : 'Departments'}
                    </Box>
                    {p.departments.length > 1 && (
                        <Box sx={{ fontSize: 13, fontWeight: 700, color: 'text.primary' }}>{p.departments.length}</Box>
                    )}
                </Box>
                <Box sx={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {p.departments.length > 0 ? p.departments.map((d) => (
                        <Box key={d.id} sx={{
                            fontSize: 12, px: '10px', py: '3px', borderRadius: '10px',
                            bgcolor: 'action.hover', color: 'text.primary', fontWeight: 500,
                        }}>{d.name}</Box>
                    )) : (
                        <Box sx={{ fontSize: 12, color: 'warning.dark' }}>⚠ No department</Box>
                    )}
                </Box>
            </Box>

            <AuditTrail
                createdAt={p.createdAt} createdBy={p.createdByName}
                updatedAt={p.updatedAt} updatedBy={p.updatedByName} />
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
            aria-label={title}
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

function AddCard({ onClick }: { onClick: () => void }) {
    return (
        <Box
            component="button"
            onClick={onClick}
            sx={{
                bgcolor: 'action.hover', border: '2px dashed', borderColor: 'divider',
                borderRadius: '12px', p: '40px 20px', minHeight: 300,
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                cursor: 'pointer', fontFamily: 'inherit', textAlign: 'center',
                color: 'text.secondary', transition: 'all 0.15s',
                '&:hover': { borderColor: 'primary.main', bgcolor: softBg('primary'), transform: 'translateY(-2px)' },
            }}
        >
            <Box sx={{
                width: 56, height: 56, borderRadius: '50%',
                bgcolor: 'background.paper', border: '2px dashed', borderColor: 'divider',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 24, color: 'text.secondary', mb: '12px',
            }}>+</Box>
            <Box sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary', mb: '4px' }}>Create a new project</Box>
            <Box sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.5 }}>
                Set up a project code, choose its departments<br/>and what it can be logged against
            </Box>
        </Box>
    )
}

/* ────── small UI bits ──────────────────────────────────────────────────── */

/* ════════════════════════════════════════════════════════════════════════ */
/* Form dialog                                                               */
/* ════════════════════════════════════════════════════════════════════════ */

function ProjectFormDialog(props: {
    open: boolean
    title: string
    initial?: Project
    departments: Department[]
    activityTypes: ProjectActivityType[]
    components: ProjectComponent[]
    projectTypes: ProjectType[]
    isPending: boolean
    error: Error | null
    onClose: () => void
    onSubmit: (payload: UpsertProjectRequest) => void
}) {
    const i = props.initial
    const [name, setName] = useState(i?.name ?? '')
    const [code, setCode] = useState(i?.code ?? '')
    const [description, setDescription] = useState(i?.description ?? '')
    const [status, setStatus] = useState<ProjectStatus>(i?.status ?? 'Active')
    const [departmentIds, setDepartmentIds] = useState<number[]>(i?.departments.map((d) => d.id) ?? [])
    const [missingDepartment, setMissingDepartment] = useState(false)
    const [colorKey, setColorKey] = useState<string>(i ? themeKey(i.colorKey) : 'blue')
    const [icon, setIcon] = useState(i?.icon ?? DEFAULT_ICON)
    const [activityTypeIds, setActivityTypeIds] = useState<number[]>(i?.activities.map((a) => a.id) ?? [])
    const [componentIds, setComponentIds] = useState<number[]>(i?.components.map((c) => c.id) ?? [])
    const [projectTypeIds, setProjectTypeIds] = useState<number[]>(i?.types.map((t) => t.id) ?? [])

    // Offers what is enabled now, plus anything this project is already assigned:
    // a type disabled after the fact stays visible so an unrelated edit cannot
    // silently drop it from the project.
    const activityOptions = props.activityTypes.filter(
        (a) => a.isActive || activityTypeIds.includes(a.id),
    )
    const componentOptions = props.components.filter(
        (c) => c.isActive || componentIds.includes(c.id),
    )
    const projectTypeOptions = props.projectTypes.filter(
        (t) => t.isActive || projectTypeIds.includes(t.id),
    )

    // Auto-generate a code from the name as the user types, only for new
    // projects with no manual code yet. Adjusted during render (not an effect)
    // per https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
    // so it stays in sync without an extra render pass, and stops once the user
    // edits the code field directly.
    const [prevName, setPrevName] = useState(name)
    if (!props.initial && name !== prevName) {
        setPrevName(name)
        if (!name.trim()) {
            setCode('')
        } else {
            const slug = name
                .split(/\s+/)
                .filter(Boolean)
                .map((w) => w[0]?.toUpperCase() || '')
                .join('')
                .padEnd(3, 'X')
                .slice(0, 5)
            setCode(`${slug}-001`)
        }
    }

    const submit = () => {
        // A project with no department is visible to nobody but an admin, so the
        // dialog refuses to make one rather than saving it and letting the API
        // reject it a round trip later.
        if (departmentIds.length === 0) {
            setMissingDepartment(true)
            return
        }

        props.onSubmit({
            name: name.trim(),
            code: code.trim(),
            description: description.trim(),
            isActive: status !== 'Inactive',
            status,
            departmentIds,
            colorKey,
            icon: icon.trim() || DEFAULT_ICON,
            activityTypeIds,
            componentIds,
            projectTypeIds,
        })
    }

    return (
        <AppDialog open={props.open} onClose={props.onClose} maxWidth="sm">
            <AppDialogTitle>{props.title}</AppDialogTitle>
            <AppDialogContent>
                <Stack spacing={2}>
                    <Stack direction="row" spacing={2}>
                        <TextField
                            label="Icon"
                            value={icon}
                            onChange={(e) => setIcon(e.target.value)}
                            sx={{ width: 90 }}
                            inputProps={{ maxLength: 8 }}
                            helperText="emoji"
                        />
                        <TextField
                            label="Name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            fullWidth
                            required
                            inputProps={{ maxLength: 150 }}
                            autoFocus
                        />
                        <TextField
                            label="Code"
                            value={code}
                            onChange={(e) => setCode(e.target.value.toUpperCase())}
                            sx={{ width: 160 }}
                            required
                            inputProps={{ maxLength: 20 }}
                        />
                    </Stack>

                    <TextField
                        label="Description"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        fullWidth
                        multiline
                        minRows={2}
                        inputProps={{ maxLength: 500 }}
                    />

                    <Stack direction="row" spacing={2}>
                        <TextField
                            select
                            label="Status"
                            value={status}
                            onChange={(e) => setStatus(e.target.value as ProjectStatus)}
                            sx={{ flex: 1 }}
                        >
                            <MenuItem value="Active">Active</MenuItem>
                            <MenuItem value="OnHold">On Hold</MenuItem>
                            <MenuItem value="Inactive">Inactive</MenuItem>
                        </TextField>
                        <TextField
                            select
                            label="Color theme"
                            value={colorKey}
                            onChange={(e) => setColorKey(e.target.value)}
                            sx={{ width: 160 }}
                        >
                            {COLOR_KEYS.map((c) => (
                                <MenuItem key={c} value={c}>
                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                        <Box sx={{ width: 14, height: 14, borderRadius: '3px', background: HEADER_GRADIENTS[c], border: '1px solid rgba(0,0,0,0.12)' }} />
                                        {c}
                                    </Box>
                                </MenuItem>
                            ))}
                        </TextField>
                    </Stack>

                    <TextField
                        select
                        required
                        id="project-departments"
                        label="Departments"
                        value={departmentIds}
                        onChange={(e) => {
                            setDepartmentIds((e.target.value as unknown as number[]).map(Number))
                            setMissingDepartment(false)
                        }}
                        fullWidth
                        error={missingDepartment}
                        helperText={missingDepartment
                            ? 'Select at least one department.'
                            : 'Who can see this project, and log time to it.'}
                        SelectProps={{
                            multiple: true,
                            renderValue: (selected) => (
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                                    {(selected as number[]).map((id) => (
                                        <Chip
                                            key={id}
                                            size="small"
                                            label={props.departments.find((d) => d.id === id)?.name ?? id}
                                        />
                                    ))}
                                </Box>
                            ),
                        }}
                    >
                        {props.departments.map((d) => (
                            <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
                        ))}
                    </TextField>

                    <TextField
                        select
                        id="project-activities"
                        label="Activities"
                        value={activityTypeIds}
                        onChange={(e) => setActivityTypeIds(
                            (e.target.value as unknown as number[]).map(Number),
                        )}
                        fullWidth
                        helperText="Which activities time can be logged against. Leave empty to allow them all."
                        SelectProps={{
                            multiple: true,
                            renderValue: (selected) => (
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                                    {(selected as number[]).map((id) => (
                                        <Chip
                                            key={id}
                                            size="small"
                                            label={activityOptions.find((a) => a.id === id)?.name ?? id}
                                        />
                                    ))}
                                </Box>
                            ),
                        }}
                    >
                        {activityOptions.map((a) => (
                            <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>
                        ))}
                    </TextField>

                    <TextField
                        select
                        id="project-type"
                        label="Project types"
                        value={projectTypeIds}
                        onChange={(e) => setProjectTypeIds(
                            (e.target.value as unknown as number[]).map(Number),
                        )}
                        fullWidth
                        helperText="What kinds of engagement this project is. Leave empty to classify it later."
                        SelectProps={{
                            multiple: true,
                            renderValue: (selected) => (
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                                    {(selected as number[]).map((id) => (
                                        <Chip
                                            key={id}
                                            size="small"
                                            label={projectTypeOptions.find((t) => t.id === id)?.name ?? id}
                                        />
                                    ))}
                                </Box>
                            ),
                        }}
                    >
                        {projectTypeOptions.map((t) => (
                            <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>
                        ))}
                    </TextField>

                    <TextField
                        select
                        id="project-components"
                        label="Components"
                        value={componentIds}
                        onChange={(e) => setComponentIds(
                            (e.target.value as unknown as number[]).map(Number),
                        )}
                        fullWidth
                        helperText="Which deliverables this project is made up of."
                        SelectProps={{
                            multiple: true,
                            renderValue: (selected) => (
                                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                                    {(selected as number[]).map((id) => (
                                        <Chip
                                            key={id}
                                            size="small"
                                            label={componentOptions.find((c) => c.id === id)?.name ?? id}
                                        />
                                    ))}
                                </Box>
                            ),
                        }}
                    >
                        {componentOptions.map((c) => (
                            <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>
                        ))}
                    </TextField>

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
                    onClick={submit}
                >
                    Save
                </Button>
            </AppDialogActions>
        </AppDialog>
    )
}

export default ProjectsPanel
