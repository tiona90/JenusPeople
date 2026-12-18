export interface Department {
    id: number
    name: string
    code: string
    isActive: boolean
    createdAt: string
    /** Who created / last updated it; null on a row predating the audit stamps or whose author has left. */
    createdByName?: string | null
    updatedAt?: string | null
    updatedByName?: string | null
}