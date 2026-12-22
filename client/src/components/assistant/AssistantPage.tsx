import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import Avatar from '@mui/material/Avatar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded'
import SendRoundedIcon from '@mui/icons-material/SendRounded'
import { askAssistant, getAssistantStatus, getAssistantSuggestions } from '../../lib/api'
import type { AssistantAnswer, AssistantHistoryTurn } from '../../lib/api'
import { useStore } from '../../lib/mobx'

/**
 * The HR Assistant: ask in plain words what is waiting, who is away, whose balance is low,
 * who is late and whose timesheet is missing. The conversation lives in this component only.
 * Everything the server sends — including names it echoes back from the question — is
 * rendered as plain text, never as HTML.
 */
const MAX_LENGTH = 500
const HISTORY_TURNS = 10
const HISTORY_TEXT = 500
const ERROR_TEXT = "Sorry, I couldn't answer that. Please try again."

type Turn =
    | { id: number; from: 'user'; text: string }
    | { id: number; from: 'assistant'; text: string; items: AssistantAnswer['items'] }

// The turns so far as the server wants them: oldest first, no error bubbles, no leading assistant turn,
// the last HISTORY_TURNS, each cut to HISTORY_TEXT characters.
function buildHistory(turns: Turn[]): AssistantHistoryTurn[] {
    const kept = turns.filter((t) => !(t.from === 'assistant' && t.text === ERROR_TEXT))
    // Cap first, then drop a leading assistant turn: the cap can itself land on one.
    const window = kept.slice(-HISTORY_TURNS)
    while (window.length > 0 && window[0].from === 'assistant') window.shift()
    return window.map((t) => ({ role: t.from, text: t.text.slice(0, HISTORY_TEXT) }))
}

function SparkleAvatar() {
    return (
        <Avatar sx={{ width: 32, height: 32, bgcolor: 'primary.main', color: 'primary.contrastText' }}>
            <AutoAwesomeRoundedIcon sx={{ fontSize: 18 }} />
        </Avatar>
    )
}

export default function AssistantPage() {
    const { authStore } = useStore()
    const navigate = useNavigate()
    const firstName = (authStore.user?.displayName ?? '').trim().split(/\s+/)[0]
    const [turns, setTurns] = useState<Turn[]>([])
    const [draft, setDraft] = useState('')
    const [answerChips, setAnswerChips] = useState<string[] | null>(null)
    const nextId = useRef(1)
    const endRef = useRef<HTMLDivElement>(null)

    const { data: suggestions = [] } = useQuery({ queryKey: ['assistant', 'suggestions'], queryFn: getAssistantSuggestions })

    // A failing status request just leaves the plain footer.
    const { data: status } = useQuery({ queryKey: ['assistant', 'status'], queryFn: getAssistantStatus, retry: false })

    const ask = useMutation({
        mutationFn: ({ message, history }: { message: string; history: AssistantHistoryTurn[] }) => askAssistant(message, history),
        onSuccess: (answer) => {
            setTurns((t) => [...t, { id: nextId.current++, from: 'assistant', text: answer.text, items: answer.items ?? [] }])
            // An answer that offers its own follow-ups (an unknown question does) replaces the opening chips.
            setAnswerChips(answer.suggestions?.length ? answer.suggestions : null)
        },
        onError: () => {
            setTurns((t) => [...t, { id: nextId.current++, from: 'assistant', text: ERROR_TEXT, items: [] }])
        },
    })

    useEffect(() => {
        endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
    }, [turns.length, ask.isPending])

    function send(raw: string) {
        const message = raw.trim()
        if (!message || ask.isPending) return
        const history = buildHistory(turns)
        setTurns((t) => [...t, { id: nextId.current++, from: 'user', text: message }])
        setDraft('')
        ask.mutate({ message, history })
    }

    function onKeyDown(e: KeyboardEvent) {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            send(draft)
        }
    }

    const chips = answerChips ?? suggestions

    return (
        <Box sx={{ minHeight: 'calc(100vh - 120px)', display: 'flex', flexDirection: 'column', bgcolor: 'action.hover', borderRadius: 3, p: { xs: 2, md: 3 } }}>
            <Box sx={{ mb: 2 }}>
                <Typography variant="h5" sx={{ fontWeight: 700 }}>Assistant</Typography>
                <Typography variant="body2" color="text.secondary">Ask about your departments' leave, attendance and timesheets.</Typography>
            </Box>

            <Box sx={{ flex: 1, width: '100%', maxWidth: 760, mx: 'auto', display: 'flex', flexDirection: 'column' }}>
                <Stack spacing={2} sx={{ flex: 1, pb: 2 }} aria-live="polite">
                    <Stack direction="row" spacing={1.5} alignItems="flex-start">
                        <SparkleAvatar />
                        <Box sx={{ bgcolor: 'background.paper', borderRadius: 3, borderTopLeftRadius: 4, px: 2, py: 1.5, maxWidth: '85%', boxShadow: 1 }}>
                            <Typography variant="body2">
                                {`Hi ${firstName}. I can tell you what's waiting for you, who's away, whose balance is low, who's late today and whose timesheet is missing.`}
                            </Typography>
                        </Box>
                    </Stack>

                    {turns.map((turn) =>
                        turn.from === 'user' ? (
                            <Box key={turn.id} sx={{ alignSelf: 'flex-end', bgcolor: 'primary.main', color: 'primary.contrastText', borderRadius: 3, px: 2, py: 1.25, maxWidth: '85%' }}>
                                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{turn.text}</Typography>
                            </Box>
                        ) : (
                            <Stack key={turn.id} direction="row" spacing={1.5} alignItems="flex-start">
                                <SparkleAvatar />
                                <Box sx={{ bgcolor: 'background.paper', borderRadius: 3, px: 2, py: 1.5, maxWidth: '85%', boxShadow: 1 }}>
                                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{turn.text}</Typography>
                                    {turn.items.length > 0 && (
                                        <Box component="ul" sx={{ listStyle: 'none', m: 0, mt: 1, p: 0 }}>
                                            {turn.items.map((item, i) => (
                                                <Box component="li" key={i} sx={{ py: 0.5, borderTop: i === 0 ? 'none' : 1, borderColor: 'divider' }}>
                                                    {item.link ? (
                                                        <Box
                                                            component="button"
                                                            type="button"
                                                            onClick={() => navigate(item.link as string)}
                                                            sx={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%', '&:hover .item-title': { textDecoration: 'underline' }, '&:focus-visible': { outline: 2, outlineStyle: 'solid', outlineColor: 'primary.main' } }}
                                                        >
                                                            <Typography className="item-title" variant="body2" sx={{ fontWeight: 600, color: 'primary.main', overflowWrap: 'anywhere' }}>{item.title}</Typography>
                                                            {item.subtitle && <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{item.subtitle}</Typography>}
                                                        </Box>
                                                    ) : (
                                                        <>
                                                            <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{item.title}</Typography>
                                                            {item.subtitle && <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{item.subtitle}</Typography>}
                                                        </>
                                                    )}
                                                </Box>
                                            ))}
                                        </Box>
                                    )}
                                </Box>
                            </Stack>
                        ),
                    )}

                    {ask.isPending && (
                        <Stack direction="row" spacing={1.5} alignItems="center" data-testid="assistant-typing">
                            <SparkleAvatar />
                            <Typography variant="body2" color="text.secondary">Thinking…</Typography>
                        </Stack>
                    )}
                    <div ref={endRef} />
                </Stack>

                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 1.5 }}>
                    {chips.map((s) => (
                        <Chip key={s} label={s} variant="outlined" onClick={() => send(s)} disabled={ask.isPending} sx={{ bgcolor: 'background.paper', borderRadius: 99 }} />
                    ))}
                </Stack>

                <Box sx={{ bgcolor: 'background.paper', borderRadius: 3, boxShadow: 1, p: 1.5 }}>
                    <TextField
                        multiline
                        minRows={2}
                        maxRows={6}
                        fullWidth
                        variant="standard"
                        placeholder="Ask about approvals, absences, balances, attendance or timesheets…"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={onKeyDown}
                        slotProps={{
                            htmlInput: { maxLength: MAX_LENGTH, 'aria-label': 'Message' },
                            input: { disableUnderline: true },
                        }}
                    />
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1 }}>
                        <Typography variant="caption" color="text.secondary">Answers use your departments' data in WorkTrack.{status?.claude ? ' Questions are processed by Claude.' : ''}</Typography>
                        <Button
                            variant="contained"
                            endIcon={<SendRoundedIcon />}
                            disabled={!draft.trim() || ask.isPending}
                            onClick={() => send(draft)}
                            sx={{ borderRadius: 99, textTransform: 'none', fontWeight: 600 }}
                        >
                            Send
                        </Button>
                    </Stack>
                </Box>
            </Box>
        </Box>
    )
}
