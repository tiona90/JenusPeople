import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Grid from '@mui/material/Grid'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import { getAppSettings, resetReminders, updateAppSettings } from '../../lib/api'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import type { AppSettings, ReminderFrequency, ReminderSetting } from '../../lib/types'
import type { SxColor } from '../../lib/theme-tokens'
import { describeReminderCalendar, reminderScheduleClause } from '../../lib/working-week'
import NotificationsActiveRoundedIcon from '@mui/icons-material/NotificationsActiveRounded'
import MarkEmailReadRoundedIcon from '@mui/icons-material/MarkEmailReadRounded'
import EventRepeatRoundedIcon from '@mui/icons-material/EventRepeatRounded'
import EventBusyRoundedIcon from '@mui/icons-material/EventBusyRounded'
import { SweetAlert, StatCard, StatGrid } from '../ui'

// ── Static reminder catalogue (display metadata; configurable state comes from
// the backend, keyed by the same id) ─────────────────────────────────────────
type ReminderMeta = { id: string; emoji: string; name: string; desc: string; tail: string }

const REMINDERS_META: ReminderMeta[] = [
    { id: 'pending-approvals', emoji: '⏳', name: 'Pending Approvals', desc: 'Remind managers when leave or timesheets are awaiting their review.', tail: "each manager receives a summary of their department's pending leave requests and timesheets." },
    { id: 'late-submissions', emoji: '📋', name: 'Late Timesheet Submissions', desc: 'Remind team members to submit their timesheets.', tail: "team members who haven't submitted their timesheet for the last week past its submission deadline will be reminded." },
    { id: 'daily-attendance-report', emoji: '📋', name: 'Daily Attendance Report', desc: "Each working morning, email a report on the previous working day — late check-ins, missed check-ins and check-outs, overtime, unsubmitted timesheets and leave — to HR Administrators and Managers for their departments, and to each Employee for their own attendance.", tail: "HR Administrators and Managers receive their departments' report; each Employee receives a report of their own attendance only, and only when there is something on it." },
    { id: 'low-balance', emoji: '🔔', name: 'Low Leave Balance', desc: 'Alert employees when their leave balance is running low.', tail: 'employees with fewer than 5 days remaining will be notified.' },
    { id: 'department-digest', emoji: '📊', name: 'Department Digest', desc: 'Weekly summary of department metrics and trends.', tail: "department managers receive a digest of their team's metrics." },
    { id: 'birthday-reminder', emoji: '🎂', name: 'Birthday Reminders', desc: 'Notify the team about upcoming employee birthdays.', tail: "you'll see any team members with birthdays that week." },
    { id: 'check-in', emoji: '🟢', name: 'Check-In Reminder', desc: 'Remind employees to check in at the start of their workday.', tail: "employees who haven't checked in will be reminded to do so." },
    { id: 'check-out', emoji: '🔴', name: 'Check-Out Reminder', desc: 'Remind employees to check out at the end of their workday.', tail: 'employees still checked in will be reminded to check out and complete their timesheet.' },
    { id: 'timesheet-before-leave', emoji: '🏖️', name: 'Timesheet Before Leave', desc: "Remind employees to submit this week's timesheet before going on leave, when it falls due while they are away.", tail: "employees whose approved leave starts on the next working day and runs past this week's timesheet deadline will be asked to submit it first." },
]
const META_BY_ID = new Map(REMINDERS_META.map((m) => [m.id, m]))

// "Every working day" and "the first working day of each week" are the server's
// rule (ReminderSchedule), not a turn of phrase: a reminder is never sent on a
// weekend or public holiday, and its time is read on the Organization time zone's
// clock. The panel used to say "Every day" while the scheduler did exactly that.
function reminderPreview(r: ReminderSetting): { when: string; rest: string } {
    const meta = META_BY_ID.get(r.id)
    return { when: reminderScheduleClause(r), rest: `, ${meta?.tail ?? 'the reminder will be sent.'}` }
}

// ── Card chrome (mirrors AppSettingsPanel) ───────────────────────────────────
function Card({ title, icon, sub, head, headBg, borderColor, children }: {
    title: string; icon: string; sub?: string; head?: React.ReactNode
    headBg?: SxColor; borderColor?: SxColor; children: React.ReactNode
}) {
    return (
        <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: borderColor ?? 'divider', borderRadius: '10px', overflow: 'hidden' }}>
            <Box sx={{ px: 2.25, py: 1.75, borderBottom: '1px solid', borderColor: 'divider', bgcolor: headBg ?? 'action.hover', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Box>
                    <Typography sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary', display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Box component="span" sx={{ fontSize: 16 }}>{icon}</Box>{title}
                    </Typography>
                    {sub && <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.25 }}>{sub}</Typography>}
                </Box>
                {head}
            </Box>
            <Box sx={{ p: 2.25 }}>{children}</Box>
        </Box>
    )
}

/* A switch and the sentence explaining it. `indent` marks a row that only means
   anything while the row above it is on, and `disabled` is how that is enforced — the
   child's own value is left alone, so turning the parent back on restores the choice
   that was made. Mirrors ToggleRow in AppSettingsPanel. */
function ToggleRow({ label, desc, checked, onChange, disabled = false, indent = false }: {
    label: string; desc: string; checked: boolean; onChange: (v: boolean) => void
    disabled?: boolean; indent?: boolean
}) {
    return (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, py: 1.5, pl: indent ? 2.5 : 0, opacity: disabled ? 0.45 : 1, borderBottom: '1px solid', borderColor: 'divider', '&:last-of-type': { borderBottom: 'none' } }}>
            <Box sx={{ flex: 1 }}>
                <Typography sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary' }}>
                    {indent && <Box component="span" sx={{ color: 'text.disabled', mr: 0.75 }}>↳</Box>}
                    {label}
                </Typography>
                <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.4 }}>{desc}</Typography>
            </Box>
            {/* Without a label the switch has no accessible name at all — the label beside
                it is a plain Typography, not a <label>. Two MUI 7 traps here: `inputProps`
                is ignored (it must be `slotProps.input`), and `slotProps.input` *replaces*
                the defaults rather than merging, so role="switch" has to be restated. */}
            <Box sx={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <Switch size="small" checked={checked} disabled={disabled}
                    onChange={(e) => onChange(e.target.checked)}
                    slotProps={{ input: { role: 'switch', 'aria-label': label } }} />
            </Box>
        </Box>
    )
}

export default function OrgSettingsPanel() {
    const queryClient = useQueryClient()
    const { data: saved, isLoading, isError, error } = useQuery({ queryKey: ['appSettings'], queryFn: getAppSettings })

    const [form, setForm] = useState<AppSettings | null>(saved ?? null)
    const [showSaved, setShowSaved] = useState(false)

    // Sync the loaded settings into editable form state. Adjusted during render
    // (not an effect) per
    // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
    const [prevSaved, setPrevSaved] = useState(saved)
    if (saved !== prevSaved) {
        setPrevSaved(saved)
        if (saved) setForm(saved)
    }

    const mutation = useMutation({
        mutationFn: (data: AppSettings) => updateAppSettings(data),
        onSuccess: (data) => {
            queryClient.setQueryData(['appSettings'], data)
            setForm(data)
            setShowSaved(true)
            setTimeout(() => setShowSaved(false), 3000)
        },
    })

    const resetRemindersMutation = useMutation({
        mutationFn: resetReminders,
        onSuccess: (data) => {
            queryClient.setQueryData(['appSettings'], data)
            setForm(data)
            void SweetAlert.fire({ icon: 'success', title: 'Reminders reset', text: 'All reminders restored to factory defaults.', timer: 2200, showConfirmButton: false })
        },
        onError: (err) => SweetAlert.fire({ icon: 'error', title: 'Failed', text: getApiErrorMessage(err, 'Could not reset reminders.') }),
    })

    const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved])
    const enabledCount = form?.reminders.filter((r) => r.enabled).length ?? 0
    const enabledReminders = form?.reminders.filter((r) => r.enabled) ?? []
    const dailyCount = enabledReminders.filter((r) => r.frequency === 'daily').length
    const weeklyCount = enabledReminders.filter((r) => r.frequency === 'weekly').length
    const reminderTotal = form?.reminders.length ?? 0

    if (isLoading) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress size={28} /></Box>
    }
    if (isError || !form) {
        return <Box sx={{ p: 2 }}><Alert severity="error">{getApiErrorMessage(error, 'Failed to load settings.')}</Alert></Box>
    }

    const set = <K extends keyof AppSettings>(key: K, val: AppSettings[K]) => setForm((f) => (f ? { ...f, [key]: val } : f))

    const setReminder = (id: string, patch: Partial<ReminderSetting>) =>
        setForm((f) => (f ? { ...f, reminders: f.reminders.map((r) => (r.id === id ? { ...r, ...patch } : r)) } : f))

    const onResetReminders = async () => {
        const res = await SweetAlert.fire({
            title: 'Reset all reminders?',
            text: 'Restore every reminder to factory defaults. Your custom times and toggles will be lost.',
            icon: 'warning', showCancelButton: true, confirmButtonText: 'Yes, reset',
            cancelButtonText: 'Cancel', confirmButtonColor: '#EF4444', reverseButtons: true,
        })
        if (res.isConfirmed) resetRemindersMutation.mutate()
    }

    return (
        <Stack spacing={2}>
            {showSaved && <Alert severity="success">Settings saved successfully.</Alert>}
            {mutation.isError && <Alert severity="error">{getApiErrorMessage(mutation.error, 'Failed to save settings.')}</Alert>}

            <StatGrid columns={4} flush>
                <StatCard icon={<NotificationsActiveRoundedIcon />} tone={enabledCount > 0 ? 'primary' : 'neutral'}
                    label="Active reminders" value={enabledCount}
                    sub={`of ${reminderTotal} reminders`}
                    progress={reminderTotal > 0 ? (enabledCount / reminderTotal) * 100 : 0} />
                <StatCard icon={<MarkEmailReadRoundedIcon />} tone={form.emailNotificationsEnabled ? 'success' : 'neutral'}
                    label="Email delivery" value={form.emailNotificationsEnabled ? 'On' : 'Off'}
                    sub={form.emailNotificationsEnabled
                        ? (form.emailUrgentOnly ? 'urgent alerts only' : form.emailDailyDigest ? 'sent as a daily digest' : 'sent as they happen')
                        : 'no emails are sent'} />
                <StatCard icon={<EventRepeatRoundedIcon />} tone={enabledCount > 0 ? 'info' : 'neutral'}
                    label="Schedule" value={`${dailyCount} daily`}
                    sub={`${weeklyCount} weekly`} />
                <StatCard icon={<EventBusyRoundedIcon />} tone={form.sendYearEndWarningEmails ? 'warning' : 'neutral'}
                    label="Year-end warnings" value={form.sendYearEndWarningEmails ? 'On' : 'Off'}
                    sub={form.sendYearEndWarningEmails
                        ? (form.notifyManagersOfTeamExpiries ? 'managers copied' : 'employees only')
                        : 'not sent'} />
            </StatGrid>

            {/* Reminders */}
            <Card title="Reminders" icon="🔔" sub={`${enabledCount} of ${form.reminders.length} enabled`}>
                {/* The calendar and clock every reminder below follows. Both are set on
                    Organization › Working Week; this line is here so an admin setting
                    08:00 knows whose 08:00 it is and that Saturday sends nothing. */}
                <Alert severity="info" sx={{ mb: 1.5, fontSize: 12, py: 0.5 }}>
                    {describeReminderCalendar(form)} Change these under Organization › Working Week.
                </Alert>
                {form.reminders.map((r) => {
                    const meta = META_BY_ID.get(r.id)
                    const preview = reminderPreview(r)
                    return (
                        <Box key={r.id} sx={{ borderBottom: '1px solid', borderColor: 'divider', '&:last-of-type': { borderBottom: 'none' }, py: 1.5 }}>
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2 }}>
                                <Box sx={{ flex: 1 }}>
                                    <Typography sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary' }}>
                                        <Box component="span" sx={{ mr: 0.75 }}>{meta?.emoji ?? '🔔'}</Box>{meta?.name ?? r.id}
                                    </Typography>
                                    <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.4 }}>{meta?.desc}</Typography>
                                </Box>
                                <Switch checked={r.enabled} onChange={(e) => setReminder(r.id, { enabled: e.target.checked })} size="small" />
                            </Box>

                            {r.enabled && (
                                <Box sx={{ mt: 1.5 }}>
                                    <Grid container spacing={1.5}>
                                        <Grid size={{ xs: 12, sm: 6 }}>
                                            <Typography sx={{ fontSize: 11, fontWeight: 600, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.04em', mb: 0.5 }}>Time</Typography>
                                            <TextField
                                                type="time" size="small" fullWidth value={r.time}
                                                onChange={(e) => setReminder(r.id, { time: e.target.value })}
                                                sx={{ '& .MuiInputBase-input': { fontSize: 13 } }}
                                            />
                                        </Grid>
                                        <Grid size={{ xs: 12, sm: 6 }}>
                                            <Typography sx={{ fontSize: 11, fontWeight: 600, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.04em', mb: 0.5 }}>Frequency</Typography>
                                            <ToggleButtonGroup
                                                exclusive size="small" value={r.frequency}
                                                onChange={(_, v: ReminderFrequency | null) => v && setReminder(r.id, { frequency: v })}
                                            >
                                                <ToggleButton value="daily" sx={{ textTransform: 'none', fontSize: 12, px: 2 }}>Daily</ToggleButton>
                                                <ToggleButton value="weekly" sx={{ textTransform: 'none', fontSize: 12, px: 2 }}>Weekly</ToggleButton>
                                            </ToggleButtonGroup>
                                        </Grid>
                                    </Grid>
                                    <Box sx={{ mt: 1.5, p: '10px 14px', bgcolor: 'action.hover', border: '1px solid', borderColor: 'divider', borderRadius: '8px', fontSize: 12, color: 'text.secondary', lineHeight: 1.5 }}>
                                        <Box component="span" sx={{ fontWeight: 600, color: 'text.primary' }}>{preview.when}</Box>{preview.rest}
                                    </Box>
                                </Box>
                            )}
                        </Box>
                    )
                })}
            </Card>

            <Card title="Email Notifications" icon="📧">
                <ToggleRow label="Notification emails" desc="Send reminders and alerts via email"
                    checked={form.emailNotificationsEnabled} onChange={(v) => set('emailNotificationsEnabled', v)} />
                <ToggleRow label="Daily digest" desc="Single email per day with all notifications"
                    checked={form.emailDailyDigest} onChange={(v) => set('emailDailyDigest', v)} />
                <ToggleRow label="Urgent alerts only" desc="Only send critical issues, not routine reminders"
                    checked={form.emailUrgentOnly} onChange={(v) => set('emailUrgentOnly', v)} />
                {/* Which emails go out is an email preference, so both of these live here
                    rather than on the leave-year form they used to sit on. The lead times
                    are fixed points of the rollover, not settings — see
                    YEAR_END_WARNING_DAYS in AppSettingsPanel. */}
                <ToggleRow label="Send year-end warning emails"
                    desc="Emails employees with days at risk, 30 and 7 days before year end"
                    checked={form.sendYearEndWarningEmails} onChange={(v) => set('sendYearEndWarningEmails', v)} />
                <ToggleRow indent disabled={!form.sendYearEndWarningEmails}
                    label="Also notify their manager"
                    desc="CC the employee's manager on those warning emails"
                    checked={form.notifyManagersOfTeamExpiries} onChange={(v) => set('notifyManagersOfTeamExpiries', v)} />
            </Card>

            {/* Reset lives with the reminders it resets, and is a preference reset — the
                irreversible data deletion that used to sit beside it under a "Danger
                Zone" heading has been removed. */}
            <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', alignItems: 'center' }}>
                <Button variant="outlined" size="small" onClick={onResetReminders} disabled={resetRemindersMutation.isPending}
                    startIcon={resetRemindersMutation.isPending ? <CircularProgress size={13} color="inherit" /> : null}
                    sx={{ textTransform: 'none', borderColor: 'divider', color: 'text.secondary' }}>
                    ↻ Reset reminders to defaults
                </Button>
                <Button variant="contained" size="small" onClick={() => form && mutation.mutate(form)} disabled={!isDirty || mutation.isPending}
                    startIcon={mutation.isPending ? <CircularProgress size={13} color="inherit" /> : null}
                    sx={{ textTransform: 'none', boxShadow: 'none' }}>
                    {mutation.isPending ? 'Saving…' : '💾 Save changes'}
                </Button>
            </Box>
        </Stack>
    )
}
