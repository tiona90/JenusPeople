import type { Gender, UserRole } from './user'

/**
 * Re-exported from `./user`, where it moved once it stopped being admin-only
 * data: `UserInfo` carries it too, because the leave picker reads it. Kept
 * exported from here so the admin panels' imports did not all have to move.
 */
export type { Gender }

export interface AdminUser {
    id: string
    userName: string
    email: string
    displayName: string
    imageUrl: string
    phoneNumber?: string | null
    dateOfBirth?: string | null // ISO date "yyyy-MM-dd"
    gender?: Gender | null
    emailConfirmed: boolean
    /**
     * Whether the account may sign in. A leaver is switched off rather than
     * deleted — deleting them nulls out every approval they ever gave. Distinct
     * from presence (which is about being checked in right now) and from the
     * temporary lockout that failed password attempts cause.
     */
    isActive: boolean
    /** When the account was created and by whom; the author is null for accounts predating the stamps or whose creator has left. */
    createdAt?: string | null
    createdByName?: string | null
    updatedAt?: string | null
    updatedByName?: string | null
    roles: UserRole[]
    /**
     * The departments assigned through UserDepartment: an HR Administrator's whole
     * scope, a Manager's extra departments, empty otherwise. Optional only for an
     * API predating the field.
     */
    departmentIds?: number[]
    /**
     * Present only on the create response: whether the welcome email carrying
     * the set-your-password link actually went out.
     */
    inviteEmailSent?: boolean | null
}

/**
 * No password: an admin never sets one. The account is created without a
 * password and its owner chooses theirs from the welcome email's link.
 */
export interface AdminCreateUserRequest {
    email: string
    displayName: string
    roles: UserRole[]
    /** Null for a System Administrator, who belongs to no department. */
    departmentId: number | null
    phoneNumber?: string | null
    dateOfBirth?: string | null
    /**
     * Required for an Employee or a Manager, and null for a System Administrator — the same
     * role-dependent rule as `departmentId`; the API refuses either the other
     * way round. See `genderError` in `lib/validation/person.ts`.
     */
    gender: Gender | null
    /**
     * The departments an HR Administrator runs — at least one for that role, and
     * null for every other, which the API refuses the field for. See
     * `hrDepartmentsError` in `lib/validation/person.ts`.
     */
    departmentIds: number[] | null
    managerId?: string | null
    jobTitle?: string | null
    /**
     * Required for an Employee or a Manager, and null for a System Administrator — the same
     * role-dependent rule as `departmentId`, since both live in the Profile
     * section the dialog hides for a System Administrator.
     */
    employmentStartDate: string | null
    annualLeaveEntitlement?: number
}

/**
 * A full replace, not a patch — the server assigns every field it carries, so
 * a null clears the stored value rather than leaving it alone.
 */
export interface AdminUpdateUserRequest {
    email: string
    displayName: string
    phoneNumber?: string | null
    dateOfBirth?: string | null
    /**
     * Required for an Employee or a Manager — the API refuses a null, so an
     * account that predates the field has to be given one the next time it is
     * saved, as with the date of birth — and null for a System Administrator, for whom the API
     * refuses a value. The server reads the *stored* role to tell which, so the
     * roles call has to land before this one on a role change.
     */
    gender: Gender | null
}

export interface AdminSetUserRolesRequest {
    roles: UserRole[]
}

/** A replace, not a patch: the full set an HR Administrator is assigned. */
export interface AdminSetUserDepartmentsRequest {
    departmentIds: number[]
}

/**
 * The state to put the account into, rather than a verb, so a repeated or
 * racing call cannot flip it back the other way.
 */
export interface AdminSetUserActiveRequest {
    isActive: boolean
}
