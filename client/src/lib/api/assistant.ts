import apiClient from './client'

export interface AssistantItem {
    title: string
    subtitle: string | null
    link: string | null
}

export interface AssistantAnswer {
    intent: string
    text: string
    items: AssistantItem[]
    suggestions: string[]
}

// The HR Assistant: a plain-language question about the caller's own departments. HR Administrator only on the server.
export async function askAssistant(message: string) {
    const response = await apiClient.post<AssistantAnswer>('/assistant/ask', { message })
    return response.data
}

// The questions the Assistant offers as chips. Zero-arg, so safe as a queryFn.
export async function getAssistantSuggestions() {
    const response = await apiClient.get<string[]>('/assistant/suggestions')
    return response.data
}
