import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Box, Button, Chip, CircularProgress, IconButton, TextField, Typography } from '@mui/material'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import AddIcon from '@mui/icons-material/Add'
import { addHoliday, getManagedHolidays, removeHoliday, restoreHoliday } from '../../lib/api/holidays'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import type { ManagedHoliday } from '../../lib/types'

/*
 * The year's holidays for the saved holiday calendar, as the System Administrator
 * corrects them. The downloaded list is wrong in places (date.nager.at lists
 * Christmas Eve as a Cyprus public holiday), so every date can be removed, a removed
 * official date restored, and a date of the company's own added. Each click saves at
 * once — the card's Save Changes is for the settings above, not this list.
 *
 * Imports from lib/api/holidays rather than the lib/api index, so the settings-panel
 * tests that mock the whole index stay in control of what they mock.
 */

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' })
const DAY_MONTH = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** Stored dates are calendar dates at midnight with no zone: read the first ten characters. */
function calendarDate(iso: string): Date {
    return new Date(`${iso.slice(0, 10)}T00:00:00Z`)
}

export default function HolidayCalendarEditor({ countryCode }: { countryCode: string | null }) {
    const queryClient = useQueryClient()
    const [year, setYear] = useState(() => new Date().getFullYear())
    const [adding, setAdding] = useState(false)
    const [newDate, setNewDate] = useState('')
    const [newName, setNewName] = useState('')

    const { data: holidays = [], isLoading, error } = useQuery({
        queryKey: ['holidays', 'manage', countryCode, year],
        queryFn: () => getManagedHolidays(year),
        enabled: !!countryCode,
    })

    // Every leave calendar reads ['holidays', year]; one prefix refreshes them all.
    const refresh = () => queryClient.invalidateQueries({ queryKey: ['holidays'] })

    const remove = useMutation({ mutationFn: (h: ManagedHoliday) => removeHoliday(h.id), onSuccess: refresh })
    const restore = useMutation({ mutationFn: (h: ManagedHoliday) => restoreHoliday(h.id), onSuccess: refresh })
    const add = useMutation({
        mutationFn: () => addHoliday(newDate, newName.trim()),
        onSuccess: () => {
            // The list shows one year; follow the date to its year so the new row is on screen.
            const addedYear = Number(newDate.slice(0, 4))
            if (Number.isInteger(addedYear)) setYear(addedYear)
            setAdding(false)
            setNewDate('')
            setNewName('')
            return refresh()
        },
    })

    // Each mutation keeps its own error until it runs again, so an old failure would
    // stay on screen beside a later success. Starting any action clears them all.
    const clearErrors = () => {
        remove.reset()
        restore.reset()
        add.reset()
    }

    if (!countryCode) {
        return (
            <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1.5 }}>
                Choose a holiday calendar and save to see its dates.
            </Typography>
        )
    }

    const mutationError = remove.error ?? restore.error ?? add.error
    const busy = remove.isPending || restore.isPending || add.isPending
    const canSave = /^\d{4}-\d{2}-\d{2}$/.test(newDate) && newName.trim().length > 0

    return (
        <Box sx={{ mt: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2, overflow: 'hidden' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 1, bgcolor: 'action.hover' }}>
                <IconButton size="small" aria-label="Previous year" onClick={() => setYear(y => y - 1)}>
                    <ChevronLeftIcon fontSize="small" />
                </IconButton>
                <Typography sx={{ fontSize: 13, fontWeight: 600, minWidth: 110, textAlign: 'center' }}>
                    Holidays in {year}
                </Typography>
                <IconButton size="small" aria-label="Next year" onClick={() => setYear(y => y + 1)}>
                    <ChevronRightIcon fontSize="small" />
                </IconButton>
                <Box sx={{ flex: 1 }} />
                {!adding && (
                    <Button size="small" startIcon={<AddIcon />} onClick={() => setAdding(true)}
                        sx={{ textTransform: 'none' }}>
                        Add holiday
                    </Button>
                )}
            </Box>

            {adding && (
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', px: 1.5, py: 1.25, borderTop: '1px solid', borderColor: 'divider', flexWrap: 'wrap' }}>
                    <TextField type="date" size="small" value={newDate}
                        onChange={(e) => setNewDate(e.target.value)}
                        inputProps={{ 'aria-label': 'Holiday date' }}
                        sx={{ '& .MuiInputBase-input': { fontSize: 13 } }} />
                    <TextField size="small" placeholder="Name, e.g. Company day" value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        inputProps={{ 'aria-label': 'Holiday name', maxLength: 100 }}
                        sx={{ flex: 1, minWidth: 180, '& .MuiInputBase-input': { fontSize: 13 } }} />
                    <Button size="small" variant="contained" disabled={!canSave || add.isPending}
                        onClick={() => { clearErrors(); add.mutate() }} aria-label="Save holiday"
                        sx={{ textTransform: 'none', boxShadow: 'none' }}>
                        {add.isPending ? 'Saving…' : 'Save'}
                    </Button>
                    <Button size="small" onClick={() => { setAdding(false); clearErrors() }}
                        sx={{ textTransform: 'none', color: 'text.secondary' }}>
                        Cancel
                    </Button>
                </Box>
            )}

            {mutationError && (
                <Alert severity="error" sx={{ m: 1.5 }}>{getApiErrorMessage(mutationError, 'Could not update the holiday calendar.')}</Alert>
            )}
            {error && (
                <Alert severity="error" sx={{ m: 1.5 }}>{getApiErrorMessage(error, 'Could not load the holidays.')}</Alert>
            )}

            {isLoading ? (
                <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}><CircularProgress size={18} /></Box>
            ) : holidays.length === 0 && !error ? (
                <Typography sx={{ fontSize: 12, color: 'text.secondary', px: 1.5, py: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
                    No holidays for {year}.
                </Typography>
            ) : (
                holidays.map((h) => {
                    const date = calendarDate(h.date)
                    const label = h.englishName || h.localName
                    return (
                        <Box key={h.id} data-testid={`holiday-${h.id}`}
                            sx={{
                                display: 'flex', alignItems: 'center', gap: 1.5, px: 1.5, py: 0.75,
                                borderTop: '1px solid', borderColor: 'divider',
                                opacity: h.isExcluded ? 0.6 : 1,
                            }}>
                            <Typography sx={{ fontSize: 12, color: 'text.secondary', width: 32 }}>{WEEKDAY.format(date)}</Typography>
                            <Typography sx={{ fontSize: 13, fontWeight: 600, width: 56 }}>{DAY_MONTH.format(date)}</Typography>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Typography sx={{ fontSize: 13, textDecoration: h.isExcluded ? 'line-through' : 'none' }}>{label}</Typography>
                                {h.localName && h.localName !== label && (
                                    <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>{h.localName}</Typography>
                                )}
                            </Box>
                            <Chip size="small" variant="outlined"
                                label={h.isExcluded ? 'Removed' : h.isCustom ? 'Added' : 'Official'}
                                color={h.isExcluded ? 'default' : h.isCustom ? 'primary' : 'default'}
                                sx={{ fontSize: 11, height: 22 }} />
                            {h.isExcluded ? (
                                <Button size="small" disabled={busy} onClick={() => { clearErrors(); restore.mutate(h) }}
                                    aria-label={`Restore ${label}`} sx={{ textTransform: 'none', minWidth: 72 }}>
                                    Restore
                                </Button>
                            ) : (
                                <Button size="small" color="error" disabled={busy} onClick={() => { clearErrors(); remove.mutate(h) }}
                                    aria-label={`Remove ${label}`} sx={{ textTransform: 'none', minWidth: 72 }}>
                                    Remove
                                </Button>
                            )}
                        </Box>
                    )
                })
            )}
        </Box>
    )
}
