import Box from '@mui/material/Box'
import { projectColor, type ProjectHours } from '../../lib/project-hours'

/**
 * "Time by project": the year's logged hours split by project, as a bar and a
 * legend. Shared by My Timesheets and My Attendance, so the two read one figure.
 */
export function ProjectBreakdown({ projects, total }: {
    projects: ProjectHours[]
    total: number
}) {
    if (projects.length === 0) {
        return (
            <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '12px', p: '18px 20px' }}>
                <Box sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary', mb: '4px' }}>Time by project</Box>
                <Box sx={{ fontSize: 12, color: 'text.secondary' }}>No hours logged this year yet.</Box>
            </Box>
        )
    }
    return (
        <Box sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '12px', p: '18px 20px' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mb: '14px' }}>
                <Box sx={{ fontSize: 13, fontWeight: 600, color: 'text.primary' }}>Time by project</Box>
                <Box sx={{ fontSize: 11, color: 'text.secondary' }}>YTD · {total.toFixed(0)}h total</Box>
            </Box>
            <Box sx={{ fontSize: 26, fontWeight: 700, color: 'text.primary', lineHeight: 1, mb: '14px' }}>
                {total.toFixed(0)}
                <Box component="span" sx={{ fontSize: 13, fontWeight: 500, color: 'text.secondary', ml: '4px' }}>
                    hours across {projects.length} project{projects.length === 1 ? '' : 's'}
                </Box>
            </Box>
            <Box sx={{ height: 12, bgcolor: 'action.hover', borderRadius: '6px', overflow: 'hidden', display: 'flex', mb: '14px' }}>
                {projects.map((p) => (
                    <Box
                        key={p.id}
                        title={`${p.code}: ${p.hours.toFixed(1)}h`}
                        sx={{
                            height: '100%', bgcolor: projectColor(p.id),
                            width: `${(p.hours / total) * 100}%`,
                            transition: 'opacity 0.15s', '&:hover': { opacity: 0.8 },
                        }}
                    />
                ))}
            </Box>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {projects.map((p) => (
                    <Box key={p.id} sx={{ display: 'grid', gridTemplateColumns: '10px 1fr auto auto', gap: '10px', alignItems: 'center' }}>
                        <Box sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: projectColor(p.id) }} />
                        <Box sx={{ fontSize: 12, color: 'text.primary', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <Box component="strong" sx={{ fontWeight: 600 }}>{p.code}</Box>
                            <Box component="span" sx={{ color: 'text.secondary', fontWeight: 400 }}>{` · ${p.name}`}</Box>
                        </Box>
                        <Box sx={{ fontSize: 12, color: 'text.primary', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                            {p.hours.toFixed(1)}h
                        </Box>
                        <Box sx={{ fontSize: 11, color: 'text.secondary', minWidth: 38, textAlign: 'right' }}>
                            {Math.round((p.hours / total) * 100)}%
                        </Box>
                    </Box>
                ))}
            </Box>
        </Box>
    )
}
