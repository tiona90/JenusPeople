export interface HolidayCountry {
    countryCode: string
    name: string
}

export interface PublicHoliday {
    date: string
    localName: string
    englishName: string
    countryCode: string
}

/** A holiday as the System Administrator edits it — removed official dates included. */
export interface ManagedHoliday {
    id: number
    date: string
    localName: string
    englishName: string
    /** Added by the System Administrator, not downloaded. */
    isCustom: boolean
    /** An official date the System Administrator removed; can be restored. */
    isExcluded: boolean
}
