import { useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getHolidays, returnLeave } from '../../lib/api'
import { getApiErrorMessage } from '../../lib/api/error-utils'
import { workingDaysInRange } from '../../lib/leave-year-balance'
import type { AnnualLeave } from '../../lib/types'

/** The server's messages (`LeaveReturnRule`), so the dialog says what the API would. */
const OUTSIDE_REQUEST_MESSAGE = 'The returned dates must lie within the dates requested.'
const MAX_JUSTIFICATION = 500

/**
 * HR's Return (`ReturnAnnualLeave`): narrow the request's dates — never past its
 * own, which is what lets a resubmission inside them go straight back to HR — and
 * say why. The employee is emailed and resubmits from My Leave.
 */
export default function ReturnLeaveDialog({ leave, onClose }: {
    leave: AnnualLeave | null
    onClose: () => void
}) {
    return (
        <Dialog open={leave !== null} onClose={onClose} maxWidth="xs" fullWidth>
            <DialogTitle sx={{ fontSize: 15, fontWeight: 600, color: 'text.primary', pb: 1 }}>
                Return leave request
            </DialogTitle>
            {leave && <ReturnLeaveDialogBody key={leave.id} leave={leave} onClose={onClose} />}
        </Dialog>
    )
}

function ReturnLeaveDialogBody({ leave, onClose }: { leave: AnnualLeave; onClose: () => void }) {
    const queryClient = useQueryClient()
    const requestedStart = leave.startDate.slice(0, 10)
    const requestedEnd = leave.endDate.slice(0, 10)
    const [startDate, setStartDate] = useState(requestedStart)
    const [endDate, setEndDate] = useState(requestedEnd)
    const [comment, setComment] = useState('')

    /* Public holidays inside the request, so the count matches what the server
       charges. The returned dates lie inside the request's, so its start and end
       years cover them; same keys as the apply page, so the cache is shared. Until
       they arrive the count is weekdays, which errs high. */
    const startYear = Number(requestedStart.slice(0, 4))
    const endYear = Number(requestedEnd.slice(0, 4))
    const { data: startYearHolidays = [] } = useQuery({
        queryKey: ['holidays', startYear],
        queryFn: () => getHolidays(startYear),
        staleTime: 60 * 60 * 1000,
    })
    const { data: endYearHolidays = [] } = useQuery({
        queryKey: ['holidays', endYear],
        queryFn: () => getHolidays(endYear),
        enabled: endYear !== startYear,
        staleTime: 60 * 60 * 1000,
    })
    const holidays = useMemo(
        () => new Set([...startYearHolidays, ...endYearHolidays].map((h) => h.date.slice(0, 10))),
        [startYearHolidays, endYearHolidays],
    )

    const mutation = useMutation({
        mutationFn: () => returnLeave(leave.id, { startDate, endDate, comment: comment.trim() }),
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: ['annualLeaves'] })
            onClose()
        },
    })

    const outside = !startDate || !endDate || startDate > endDate
        || startDate < requestedStart || endDate > requestedEnd
    const days = workingDaysInRange(startDate, endDate, holidays)
    const canSubmit = !outside && comment.trim().length > 0 && !mutation.isPending

    return (
        <>
            <DialogContent sx={{ px: 3, py: 2 }}>
                <Stack spacing={1.75}>
                    <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>
                        {leave.employeeName}'s request goes back to them with these dates and your justification. They can resubmit it or withdraw it.
                    </Typography>
                    <Box sx={{ display: 'flex', gap: 1.5 }}>
                        <TextField
                            label="From"
                            type="date"
                            size="small"
                            fullWidth
                            value={startDate}
                            onChange={(e) => setStartDate(e.target.value)}
                            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: requestedStart, max: requestedEnd } }}
                        />
                        <TextField
                            label="To"
                            type="date"
                            size="small"
                            fullWidth
                            value={endDate}
                            onChange={(e) => setEndDate(e.target.value)}
                            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: requestedStart, max: requestedEnd } }}
                        />
                    </Box>
                    {outside ? (
                        <Typography sx={{ fontSize: 12, color: 'error.main' }}>{OUTSIDE_REQUEST_MESSAGE}</Typography>
                    ) : (
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
                            {days === 1 ? '1 working day' : `${days} working days`}
                        </Typography>
                    )}
                    <TextField
                        label="Justification"
                        multiline
                        minRows={3}
                        maxRows={6}
                        fullWidth
                        placeholder="Why the request is being returned (the employee sees this)"
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        helperText={`${comment.trim().length}/${MAX_JUSTIFICATION}`}
                        slotProps={{ htmlInput: { maxLength: MAX_JUSTIFICATION } }}
                        sx={{ '& .MuiInputBase-input': { fontSize: 13 } }}
                    />
                    {mutation.error && (
                        <Typography sx={{ fontSize: 12, color: 'error.main' }}>
                            {getApiErrorMessage(mutation.error, 'Returning the request failed.')}
                        </Typography>
                    )}
                </Stack>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.75, gap: 1 }}>
                <Button size="small" onClick={onClose} disabled={mutation.isPending} sx={{ textTransform: 'none', color: 'text.secondary' }}>
                    Cancel
                </Button>
                <Button
                    size="small"
                    variant="contained"
                    disabled={!canSubmit}
                    onClick={() => mutation.mutate()}
                    sx={{ textTransform: 'none', boxShadow: 'none' }}
                >
                    {mutation.isPending ? 'Returning…' : 'Return to employee'}
                </Button>
            </DialogActions>
        </>
    )
}
