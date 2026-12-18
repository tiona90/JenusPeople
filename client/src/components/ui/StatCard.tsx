import Box from '@mui/material/Box'
import { softBg, type SemanticPalette } from '../../lib/theme-tokens'

/**
 * The summary tile every page opens with — one design for every role, so a number
 * on the HR dashboard reads the same as one on Departments or My Timesheets.
 *
 * The tone colours the icon chip and nothing else: the number stays in the body
 * text colour, so a page's tiles line up as one row rather than a rainbow. Where a
 * figure needs to warn ("3 overdue"), pass `tone="error"` (or `warning`) for that
 * tile — usually conditionally, so it turns calm again once the count is 0.
 *
 * Structure is load-bearing for tests: the label, value and caption are the three
 * children of one wrapper, so `getByText(label).parentElement.children[1]` is the
 * value and `[2]` the caption.
 */
export type StatTone = SemanticPalette | 'neutral'

export function StatCard({ icon, tone = 'primary', label, value, sub, progress, onClick, active }: {
    /** A `*Rounded` icon from @mui/icons-material; sized by the chip. */
    icon: React.ReactNode
    tone?: StatTone
    label: React.ReactNode
    value: React.ReactNode
    sub?: React.ReactNode
    /**
     * A thin bar under the caption, 0–100, in the tile's tone — for a figure that
     * is a share of something (active accounts of all accounts). Not part of the
     * label/value/caption trio, so it does not disturb the structure above.
     */
    progress?: number
    /** Makes the tile a filter button (Tasks, All Leave). */
    onClick?: () => void
    /** Highlights a tile that is the active filter. */
    active?: boolean
}) {
    const interactive = !!onClick
    return (
        <Box
            component={interactive ? 'button' : 'div'}
            type={interactive ? 'button' : undefined}
            onClick={onClick}
            aria-pressed={interactive ? !!active : undefined}
            sx={{
                bgcolor: 'background.paper', border: '1px solid',
                borderColor: active ? 'primary.main' : 'divider',
                boxShadow: active ? (theme) => `0 0 0 1px ${theme.palette.primary.main}` : 'none',
                borderRadius: '14px', p: '16px 18px',
                display: 'flex', alignItems: 'center', gap: '14px',
                minWidth: 0, width: '100%', textAlign: 'left', fontFamily: 'inherit', color: 'inherit',
                ...(interactive && {
                    cursor: 'pointer',
                    transition: 'border-color 0.15s, box-shadow 0.15s',
                    '&:hover': { borderColor: 'primary.main' },
                }),
            }}
        >
            <Box sx={{
                width: 46, height: 46, borderRadius: '12px', flexShrink: 0,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                bgcolor: tone === 'neutral' ? 'action.hover' : softBg(tone),
                color: tone === 'neutral' ? 'text.secondary' : `${tone}.main`,
                '& svg': { fontSize: 24 },
            }}>{icon}</Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{
                    fontSize: 11, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                    {label}
                </Box>
                <Box sx={{
                    fontSize: 26, fontWeight: 700, color: 'text.primary', lineHeight: 1.15,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>{value}</Box>
                {sub !== undefined && sub !== null && sub !== '' && (
                    <Box sx={{ fontSize: 12, color: 'text.secondary', mt: '1px' }}>{sub}</Box>
                )}
                {progress !== undefined && (
                    <Box aria-hidden sx={{ mt: '8px', height: 4, borderRadius: '2px', bgcolor: 'action.hover', overflow: 'hidden' }}>
                        <Box sx={{
                            height: '100%', borderRadius: '2px',
                            width: `${Math.max(0, Math.min(100, progress))}%`,
                            bgcolor: tone === 'neutral' ? 'text.disabled' : `${tone}.main`,
                        }} />
                    </Box>
                )}
            </Box>
        </Box>
    )
}

/** The row the tiles sit in: one column on a phone, two on a tablet, `columns` from md up. */
export function StatGrid({ columns, children, flush }: {
    columns: number
    children: React.ReactNode
    /** Drops the bottom margin, for a grid inside a Stack that already spaces its children. */
    flush?: boolean
}) {
    return (
        <Box sx={{
            display: 'grid',
            gridTemplateColumns: {
                xs: '1fr',
                sm: `repeat(${Math.min(columns, 2)}, minmax(0, 1fr))`,
                md: `repeat(${columns}, minmax(0, 1fr))`,
            },
            gap: '14px', mb: flush ? 0 : '16px',
        }}>
            {children}
        </Box>
    )
}
