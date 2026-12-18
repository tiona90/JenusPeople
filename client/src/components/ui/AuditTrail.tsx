import Box from '@mui/material/Box'
import { formatStampBy } from '../../lib/format-stamp'

/**
 * The "Created … / Updated …" pair at the foot of an admin card: when, and by whom
 * where the author is known. A row predating the audit stamps has no creation date
 * and reads "Not recorded"; one never edited reads "Never".
 */
export function AuditTrail({ createdAt, createdBy, updatedAt, updatedBy, testId = 'audit-trail' }: {
    createdAt?: string | null
    createdBy?: string | null
    updatedAt?: string | null
    updatedBy?: string | null
    testId?: string
}) {
    return (
        <Box data-testid={testId} sx={{
            px: '18px', py: '10px', borderTop: '1px solid', borderColor: 'divider',
            display: 'flex', flexDirection: 'column', gap: '3px',
            fontSize: 11.5, color: 'text.secondary',
        }}>
            <Line label="Created" at={createdAt} by={createdBy} empty="Not recorded" />
            <Line label="Updated" at={updatedAt} by={updatedBy} empty="Never" />
        </Box>
    )
}

function Line({ label, at, by, empty }: { label: string; at?: string | null; by?: string | null; empty: string }) {
    return (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <Box component="span" sx={{ fontWeight: 600 }}>{label}</Box>
            <Box component="span" sx={{ textAlign: 'right', color: at ? 'text.primary' : 'text.disabled' }}>
                {formatStampBy(at, by, empty)}
            </Box>
        </Box>
    )
}
