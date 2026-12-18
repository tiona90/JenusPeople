export interface ProjectActivityType {
    id: number
    name: string
    description: string
    icon: string
    colorKey: string
    isActive: boolean
    hoursYtd: number
    usedInProjects: number
    /** Null createdAt = a row predating the audit stamps; the authors are null when unknown or since removed. */
    createdAt?: string | null
    createdByName?: string | null
    updatedAt?: string | null
    updatedByName?: string | null
}
