import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import TaskAltRoundedIcon from '@mui/icons-material/TaskAltRounded'
import { softBg } from '../../lib/theme-tokens'

/*
 * The components Approve Timesheets and Leave Management share, so the two
 * review queues look alike: the initials beside a name and the empty-tab
 * message. Plain helpers are in lib/review-queue.
 */

export function Initials({ name }: { name: string }) {
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('')
    return (
        <Box aria-hidden sx={{
            width: 30, height: 30, borderRadius: '50%', flexShrink: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 11, fontWeight: 700,
            bgcolor: softBg('primary'), color: 'primary.dark',
        }}>
            {initials}
        </Box>
    )
}

export function EmptyQueue({ title, body, success = false }: { title: string; body: string; success?: boolean }) {
    return (
        <Box sx={{ textAlign: 'center', py: 7, px: 2 }}>
            <TaskAltRoundedIcon sx={{ fontSize: 36, color: success ? 'success.main' : 'text.disabled', mb: 1 }} />
            <Typography sx={{ fontSize: 14, fontWeight: 600, color: 'text.primary' }}>{title}</Typography>
            <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.5 }}>{body}</Typography>
        </Box>
    )
}
