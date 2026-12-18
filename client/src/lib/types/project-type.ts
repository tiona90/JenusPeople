export interface ProjectType {
    id: number
    name: string
    description: string
    icon: string
    colorKey: string
    isActive: boolean
    /** Null createdAt = a row predating the audit stamps; the authors are null when unknown or since removed. */
    createdAt?: string | null
    createdByName?: string | null
    updatedAt?: string | null
    updatedByName?: string | null
    // How many projects are classified as this type. Also what makes a type
    // undeletable — the API refuses while it is above zero.
    usedInProjects: number
}
