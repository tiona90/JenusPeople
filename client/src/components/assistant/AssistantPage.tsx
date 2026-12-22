import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import Avatar from '@mui/material/Avatar'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import Drawer from '@mui/material/Drawer'
import IconButton from '@mui/material/IconButton'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemButton from '@mui/material/ListItemButton'
import ListItemText from '@mui/material/ListItemText'
import useMediaQuery from '@mui/material/useMediaQuery'
import { useTheme } from '@mui/material/styles'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded'
import AccountBalanceWalletRoundedIcon from '@mui/icons-material/AccountBalanceWalletRounded'
import CakeRoundedIcon from '@mui/icons-material/CakeRounded'
import ChecklistRoundedIcon from '@mui/icons-material/ChecklistRounded'
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded'
import DevicesRoundedIcon from '@mui/icons-material/DevicesRounded'
import EventBusyRoundedIcon from '@mui/icons-material/EventBusyRounded'
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded'
import LockOutlinedIcon from '@mui/icons-material/LockOutlined'
import ManageSearchRoundedIcon from '@mui/icons-material/ManageSearchRounded'
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined'
import AddRoundedIcon from '@mui/icons-material/AddRounded'
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded'
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded'
import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded'
import SendRoundedIcon from '@mui/icons-material/SendRounded'
import { askAssistant, getAssistantStatus, getAssistantSuggestions } from '../../lib/api'
import type { AssistantHistoryTurn } from '../../lib/api'
import { useStore } from '../../lib/mobx'
import {
    appendTurn, createConversation, deleteConversation, formatWhen, loadConversations, saveConversations, trimConversations,
} from '../../lib/assistant-conversations'
import type { Conversation, Turn } from '../../lib/assistant-conversations'

/**
 * The HR Assistant: ask in plain words what is waiting, who is away, whose balance is low,
 * who is late and whose timesheet is missing. Conversations are kept in this browser only
 * (see lib/assistant-conversations). Everything the server sends — including names it echoes
 * back from the question — is rendered as plain text, never as HTML.
 */
const MAX_LENGTH = 500
const HISTORY_TURNS = 10
const HISTORY_TEXT = 500
const nowMs = () => Date.now()
const ERROR_TEXT = "Sorry, I couldn't answer that. Please try again."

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
        <Avatar sx={{ width: 28, height: 28, bgcolor: 'primary.main', color: 'primary.contrastText' }}>
            <AutoAwesomeRoundedIcon sx={{ fontSize: 16 }} />
        </Avatar>
    )
}

type Confirm = { kind: 'one'; id: string } | { kind: 'all' } | null

export default function AssistantPage() {
    const { authStore } = useStore()
    const navigate = useNavigate()
    const theme = useTheme()
    const wide = useMediaQuery(theme.breakpoints.up('md'))
    const firstName = (authStore.user?.displayName ?? '').trim().split(/\s+/)[0]
    const userId = authStore.user?.id ?? ''
    // A user holding both roles is HR, as the server reads them.
    const isManagerView = !!authStore.user?.roles?.includes('Manager') && !authStore.user.roles.includes('HR Administrator')
    const scopeNoun = isManagerView ? "your team's" : "your departments'"
    const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations(userId))
    // null is a new chat that has no question yet and so is not in the list.
    const [activeId, setActiveId] = useState<string | null>(null)
    const [pendingId, setPendingId] = useState<string | null>(null)
    const [draft, setDraft] = useState('')
    const [answerChips, setAnswerChips] = useState<string[] | null>(null)
    const [historyOpen, setHistoryOpen] = useState(false)
    const [confirm, setConfirm] = useState<Confirm>(null)
    const scrollerRef = useRef<HTMLDivElement>(null)
    const scrollBehavior = useRef<ScrollBehavior>('smooth')

    const turns = useMemo(() => conversations.find((c) => c.id === activeId)?.turns ?? [], [conversations, activeId])

    const { data: suggestions = [] } = useQuery({ queryKey: ['assistant', 'suggestions'], queryFn: getAssistantSuggestions })

    // A failing status request just leaves the plain footer.
    const { data: status } = useQuery({ queryKey: ['assistant', 'status'], queryFn: getAssistantStatus, retry: false })

    const ask = useMutation({
        mutationFn: ({ message, history }: { message: string; history: AssistantHistoryTurn[]; conversationId: string }) => askAssistant(message, history),
        onSuccess: (answer, vars) => {
            setConversations((l) => appendTurn(l, vars.conversationId, { from: 'assistant', text: answer.text, items: answer.items ?? [] }, nowMs()))
            // An answer that offers its own follow-ups (an unknown question does) replaces the opening chips.
            if (vars.conversationId === activeIdRef.current) setAnswerChips(answer.suggestions?.length ? answer.suggestions : null)
        },
        onError: (_e, vars) => {
            setConversations((l) => appendTurn(l, vars.conversationId, { from: 'assistant', text: ERROR_TEXT, items: [] }, nowMs()))
        },
        onSettled: () => setPendingId(null),
    })

    const activeIdRef = useRef(activeId)
    useEffect(() => { activeIdRef.current = activeId }, [activeId])

    useEffect(() => { saveConversations(userId, conversations) }, [userId, conversations])

    const thinking = ask.isPending && pendingId === activeId

    // Chat behaviour: the list scrolls inside the card and follows new messages. Only a new message,
    // the thinking indicator or opening another conversation moves it, so reading back up is left alone.
    useEffect(() => {
        const el = scrollerRef.current
        if (!el) return
        const top = el.scrollHeight
        if (typeof el.scrollTo === 'function') el.scrollTo({ top, behavior: scrollBehavior.current })
        else el.scrollTop = top
        scrollBehavior.current = 'smooth'
    }, [turns.length, thinking, activeId])

    function send(raw: string) {
        const message = raw.trim()
        if (!message || ask.isPending) return
        const history = buildHistory(turns)
        const now = nowMs()
        let conversationId = activeId
        if (conversationId == null) {
            const created = createConversation({ from: 'user', text: message }, now)
            conversationId = created.id
            setConversations((l) => trimConversations([created, ...l]))
            setActiveId(created.id)
        } else {
            setConversations((l) => appendTurn(l, conversationId as string, { from: 'user', text: message }, now))
        }
        setPendingId(conversationId)
        setDraft('')
        ask.mutate({ message, history, conversationId })
    }

    function openConversation(id: string) {
        scrollBehavior.current = 'auto'
        setActiveId(id)
        setAnswerChips(null)
        setHistoryOpen(false)
    }

    function newChat() {
        setActiveId(null)
        setAnswerChips(null)
        setHistoryOpen(false)
    }

    function confirmed() {
        if (confirm?.kind === 'one') {
            setConversations((l) => deleteConversation(l, confirm.id))
            if (activeId === confirm.id) newChat()
        } else if (confirm?.kind === 'all') {
            setConversations([])
            newChat()
        }
        setConfirm(null)
    }

    function onKeyDown(e: KeyboardEvent) {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            send(draft)
        }
    }

    const chips = answerChips ?? suggestions

    const heading = (text: string) => (
        <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.8, display: 'block', mb: 1 }}>{text}</Typography>
    )

    const sees: { icon: ReactNode; title: string; caption: string }[] = [
        { icon: <ChecklistRoundedIcon />, title: 'Approvals waiting for you', caption: 'Leave and timesheets to decide' },
        { icon: <EventBusyRoundedIcon />, title: 'Who is away', caption: 'Today and next week' },
        { icon: <AccountBalanceWalletRoundedIcon />, title: 'Leave balances and history', caption: 'One person, or low balances' },
        { icon: <AccessTimeRoundedIcon />, title: 'Attendance today', caption: 'Late, absent, not checked in' },
        { icon: <DescriptionRoundedIcon />, title: 'Timesheets', caption: 'Who has not submitted' },
        { icon: <FolderOpenRoundedIcon />, title: 'Projects and project hours', caption: 'Hours logged per project' },
        { icon: <CakeRoundedIcon />, title: 'Headcount, birthdays, anniversaries', caption: 'By department' },
    ].filter((r) => !(isManagerView && r.title.startsWith('Headcount')))

    const guardrails: { icon: ReactNode; text: string }[] = [
        { icon: <LockOutlinedIcon />, text: isManagerView ? 'Answers cover your team only' : 'Answers cover your departments only' },
        { icon: <VisibilityOffOutlinedIcon />, text: 'Leave reasons and timesheet notes are never shown' },
        status?.claude
            ? { icon: <AutoAwesomeRoundedIcon />, text: 'Questions are processed by Claude' }
            : { icon: <ManageSearchRoundedIcon />, text: 'Answered by keyword matching, no AI model' },
        { icon: <DevicesRoundedIcon />, text: 'History stays on this device' },
    ]

    const sidePanel = (
        <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, overflowY: 'auto' }}>
            <Box sx={{ pb: 2 }}>
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                    {heading('History')}
                    {conversations.length > 0 && (
                        <Button size="small" color="inherit" onClick={() => setConfirm({ kind: 'all' })} sx={{ textTransform: 'none', color: 'text.secondary', mb: 1, minWidth: 0 }}>Clear all</Button>
                    )}
                </Stack>
                <Button fullWidth variant="outlined" startIcon={<AddRoundedIcon />} onClick={newChat} sx={{ textTransform: 'none', fontWeight: 600, mb: 1 }}>New chat</Button>
                {conversations.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">Your conversations will show up here.</Typography>
                ) : (
                    <List dense disablePadding aria-label="Conversations" sx={{ maxHeight: 260, overflowY: 'auto' }}>
                        {conversations.map((c) => (
                            <ListItem
                                key={c.id}
                                disablePadding
                                sx={{ '& .conv-delete': { opacity: 0, '@media (hover: none)': { opacity: 1 } }, '&:hover .conv-delete, &:focus-within .conv-delete': { opacity: 1 } }}
                                secondaryAction={
                                    <IconButton className="conv-delete" edge="end" size="small" aria-label={`Delete conversation ${c.title}`} onClick={() => setConfirm({ kind: 'one', id: c.id })}>
                                        <DeleteOutlineRoundedIcon fontSize="small" />
                                    </IconButton>
                                }
                            >
                                <ListItemButton selected={c.id === activeId} onClick={() => openConversation(c.id)} sx={{ borderRadius: 1.5, pr: 6 }}>
                                    <ListItemText
                                        primary={c.title}
                                        secondary={formatWhen(c.updatedAt)}
                                        slotProps={{ primary: { noWrap: true, sx: { fontWeight: c.id === activeId ? 700 : 500 } } }}
                                    />
                                </ListItemButton>
                            </ListItem>
                        ))}
                    </List>
                )}
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Saved on this device only.</Typography>
            </Box>

            <Divider />
            <Box sx={{ py: 2 }}>
                {heading('What I can see')}
                <Stack spacing={1.25}>
                    {sees.map((r) => (
                        <Stack key={r.title} direction="row" spacing={1.25} alignItems="flex-start">
                            <Box sx={{ color: 'primary.main', display: 'flex', mt: 0.25, '& svg': { fontSize: 18 } }}>{r.icon}</Box>
                            <Box>
                                <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.3 }}>{r.title}</Typography>
                                <Typography variant="caption" color="text.secondary">{r.caption}</Typography>
                            </Box>
                        </Stack>
                    ))}
                </Stack>
            </Box>

            <Divider />
            <Box sx={{ pt: 2 }}>
                {heading('Guardrails')}
                <Stack spacing={1.25}>
                    {guardrails.map((g) => (
                        <Stack key={g.text} direction="row" spacing={1.25} alignItems="flex-start">
                            <Box sx={{ color: 'text.secondary', display: 'flex', mt: 0.25, '& svg': { fontSize: 18 } }}>{g.icon}</Box>
                            <Typography variant="body2">{g.text}</Typography>
                        </Stack>
                    ))}
                </Stack>
            </Box>
        </Box>
    )

    return (
        <Box sx={{ height: 'calc(100vh - 120px)', minHeight: 480, display: 'flex', flexDirection: 'column' }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2, pb: 2, borderBottom: 1, borderColor: 'divider' }}>
                <Stack direction="row" alignItems="baseline" spacing={1.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Typography variant="h5" sx={{ fontWeight: 700 }}>Assistant</Typography>
                    <Typography variant="body2" color="text.secondary">Grounded in {scopeNoun} leave, attendance and timesheets</Typography>
                </Stack>
                {!wide && (
                    <Stack direction="row" spacing={1}>
                        <Button size="small" variant="outlined" startIcon={<AddRoundedIcon />} onClick={newChat} sx={{ textTransform: 'none' }}>New chat</Button>
                        <Button size="small" variant="outlined" startIcon={<HistoryRoundedIcon />} onClick={() => setHistoryOpen(true)} sx={{ textTransform: 'none' }}>History</Button>
                    </Stack>
                )}
            </Stack>

            <Box sx={{ flex: 1, minHeight: 0, width: '100%', display: 'flex' }}>
                <Box sx={{ flex: 1, minWidth: 0, width: '100%', maxWidth: 760, mx: 'auto', px: { md: 2 }, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                    <Box ref={scrollerRef} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', pb: 2, pr: 0.5 }}>
                        <Stack spacing={2} aria-live="polite">
                            <Stack direction="row" spacing={1.5} alignItems="flex-start">
                                <SparkleAvatar />
                                <Box sx={{ minWidth: 0, pt: 0.25 }}>
                                    <Typography variant="body1" sx={{ lineHeight: 1.7 }}>
                                        {isManagerView
                                            ? `Hi ${firstName}. I can tell you what's waiting for you, who in your team is away, whose balance is low, who's late today and whose timesheet is missing.`
                                            : `Hi ${firstName}. I can tell you what's waiting for you, who's away, whose balance is low, who's late today and whose timesheet is missing.`}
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
                                        <Box sx={{ minWidth: 0, pt: 0.25 }}>
                                            <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.7 }}>{turn.text}</Typography>
                                            {turn.items.length > 0 && (
                                                <Box component="ul" sx={{ listStyle: 'none', m: 0, mt: 1.5, p: 0, borderTop: 1, borderColor: 'divider' }}>
                                                    {turn.items.map((item, i) => (
                                                        <Box component="li" key={i} sx={{ py: 0.75, borderBottom: 1, borderColor: 'divider' }}>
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

                            {thinking && (
                                <Stack direction="row" spacing={1.5} alignItems="center" data-testid="assistant-typing">
                                    <SparkleAvatar />
                                    <Typography variant="body2" color="text.secondary">Thinking…</Typography>
                                </Stack>
                            )}
                        </Stack>
                    </Box>

                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 1.5 }}>
                        {chips.map((s) => (
                            <Chip key={s} label={s} variant="outlined" onClick={() => send(s)} disabled={ask.isPending} sx={{ bgcolor: 'background.paper', borderRadius: 99 }} />
                        ))}
                    </Stack>

                    <Box sx={{ bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 3, p: 1.5 }}>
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
                            <Typography variant="caption" color="text.secondary">Answers use {scopeNoun} data in WorkTrack.{status?.claude ? ' Questions are processed by Claude.' : ''}</Typography>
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

                {wide && (
                    <Box component="aside" aria-label="Conversation history" sx={{ width: 320, flexShrink: 0, borderLeft: 1, borderColor: 'divider', pl: 3, minHeight: 0 }}>
                        {sidePanel}
                    </Box>
                )}
            </Box>

            {!wide && (
                <Drawer anchor="right" open={historyOpen} onClose={() => setHistoryOpen(false)} slotProps={{ paper: { sx: { width: 'min(320px, 90vw)', p: 2 } } }}>
                    {sidePanel}
                </Drawer>
            )}

            <Dialog open={confirm != null} onClose={() => setConfirm(null)} maxWidth="xs" fullWidth>
                <DialogTitle>{confirm?.kind === 'all' ? 'Clear all conversations?' : 'Delete this conversation?'}</DialogTitle>
                <DialogContent>
                    <DialogContentText>This removes {confirm?.kind === 'all' ? 'every saved conversation' : 'it'} from this device. It cannot be undone.</DialogContentText>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setConfirm(null)}>Cancel</Button>
                    <Button color="error" onClick={confirmed}>{confirm?.kind === 'all' ? 'Clear all' : 'Delete'}</Button>
                </DialogActions>
            </Dialog>
        </Box>
    )
}
