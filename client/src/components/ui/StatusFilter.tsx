import Box from '@mui/material/Box'

export type StatusFilterOption<T extends string> = {
    value: T
    label: string
    count: number
    /** Paint the count amber while it is above zero — the queue that needs action. */
    urgent?: boolean
}

/*
 * A segmented control for a list's status tabs: each status a pill with its
 * count. Shared by Approve Timesheets and Leave Management so the two review
 * queues filter the same way.
 */
export default function StatusFilter<T extends string>({ options, value, onChange, label = 'Filter by status' }: {
    options: StatusFilterOption<T>[]
    value: T
    onChange: (v: T) => void
    label?: string
}) {
    return (
        <Box role="tablist" aria-label={label} sx={{
            display: 'inline-flex', flexWrap: 'wrap', gap: '4px', p: '4px',
            bgcolor: 'action.hover', borderRadius: '10px',
        }}>
            {options.map((o) => {
                const selected = o.value === value
                const urgent = !!o.urgent && o.count > 0
                return (
                    <Box
                        key={o.value}
                        component="button"
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => onChange(o.value)}
                        sx={{
                            display: 'inline-flex', alignItems: 'center', gap: 1,
                            border: 'none', cursor: 'pointer', font: 'inherit',
                            px: 1.5, py: '6px', borderRadius: '7px',
                            fontSize: 13, fontWeight: selected ? 600 : 500,
                            color: selected ? 'text.primary' : 'text.secondary',
                            bgcolor: selected ? 'background.paper' : 'transparent',
                            boxShadow: selected ? '0 1px 2px rgba(16,24,40,0.12)' : 'none',
                            transition: 'background-color 120ms, color 120ms',
                            '&:hover': { color: 'text.primary', bgcolor: selected ? 'background.paper' : 'action.selected' },
                            '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 },
                        }}
                    >
                        {o.label}
                        <Box component="span" sx={{
                            minWidth: 20, px: '6px', py: '1px', borderRadius: '10px',
                            fontSize: 11, fontWeight: 600, lineHeight: 1.5, textAlign: 'center',
                            bgcolor: urgent ? 'warning.main' : selected ? 'action.selected' : 'action.hover',
                            color: urgent ? 'common.white' : 'text.secondary',
                        }}>
                            {o.count}
                        </Box>
                    </Box>
                )
            })}
        </Box>
    )
}
