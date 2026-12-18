import Box from '@mui/material/Box'
import { useTheme } from '@mui/material/styles'

/**
 * A part-to-whole ring with its total in the middle and a legend that carries the
 * numbers. The legend is the table view: every slice's name and count are written
 * out beside it, so identity never rests on colour alone, and the label text wears
 * the text inks, never the slice colour (a small dot beside it carries identity).
 *
 * Slices are separated by a gap, not a border, and a part of 0 is left out of the ring
 * but kept in the legend, so "0 failed" still reads. With nothing to show the ring is a
 * quiet grey with "No data" inside.
 *
 * Colours come from the caller (status colours for a state, the categorical slots for
 * identity — see `DONUT_SERIES` (lib/chart-colors)); this component never picks one.
 */
export interface DonutSlice {
    label: string
    value: number
    /** Any CSS colour; use a theme token for a status, a `DONUT_SERIES` (lib/chart-colors) slot for identity. */
    color: string
}

const SIZE = 132
const STROKE = 20
const GAP = 2

export function DonutChart({ slices, centerLabel, ariaLabel }: {
    slices: DonutSlice[]
    /** The word under the total, e.g. "requests". */
    centerLabel: string
    ariaLabel: string
}) {
    const theme = useTheme()
    const total = slices.reduce((sum, s) => sum + s.value, 0)
    const radius = (SIZE - STROKE) / 2
    const circumference = 2 * Math.PI * radius

    const shown = slices.filter((s) => s.value > 0)
    // A lone slice is a full ring; a gap would only leave a notch in it.
    const gap = shown.length > 1 ? GAP : 0
    const arcs = shown.map((slice, i) => {
        const before = shown.slice(0, i).reduce((sum, s) => sum + s.value, 0)
        const length = (slice.value / total) * circumference
        return { slice, dash: Math.max(length - gap, 0.5), start: (before / total) * circumference }
    })

    return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: '22px', flexWrap: 'wrap' }}>
            <Box sx={{ position: 'relative', width: SIZE, height: SIZE, flexShrink: 0 }}>
                <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={ariaLabel}>
                    <circle cx={SIZE / 2} cy={SIZE / 2} r={radius} fill="none" stroke={theme.palette.action.hover} strokeWidth={STROKE} />
                    <g transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}>
                        {arcs.map(({ slice, dash, start }) => (
                            <circle
                                key={slice.label}
                                cx={SIZE / 2} cy={SIZE / 2} r={radius}
                                fill="none" stroke={slice.color} strokeWidth={STROKE}
                                strokeDasharray={`${dash} ${circumference - dash}`}
                                strokeDashoffset={-start}
                                data-testid="donut-slice"
                            >
                                <title>{`${slice.label}: ${slice.value.toLocaleString()} (${Math.round((slice.value / total) * 100)}%)`}</title>
                            </circle>
                        ))}
                    </g>
                
                </svg>
                <Box sx={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    {total > 0 ? (
                        <>
                            <Box sx={{ fontSize: 22, fontWeight: 700, color: 'text.primary', lineHeight: 1.1 }}>{total.toLocaleString()}</Box>
                            <Box sx={{ fontSize: 11, color: 'text.secondary' }}>{centerLabel}</Box>
                        </>
                    ) : (
                        <Box sx={{ fontSize: 12, color: 'text.secondary' }}>No data</Box>
                    )}
                </Box>
            </Box>

            <Box sx={{ flex: 1, minWidth: 150 }}>
                {slices.map((s) => (
                    <Box key={s.label} sx={{ display: 'flex', alignItems: 'center', gap: '10px', py: '5px' }}>
                        <Box aria-hidden sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: s.color, flexShrink: 0 }} />
                        <Box sx={{ flex: 1, fontSize: 13, color: 'text.secondary' }}>{s.label}</Box>
                        <Box sx={{ fontSize: 13, fontWeight: 700, color: 'text.primary' }}>{s.value.toLocaleString()}</Box>
                    </Box>
                ))}
            </Box>
        </Box>
    )
}
