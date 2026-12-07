import apiClient from './client'
import type { HolidayCountry, ManagedHoliday, PublicHoliday } from '../types'

export async function getHolidayCountries() {
    const response = await apiClient.get<HolidayCountry[]>('/holidays/countries')
    return response.data
}

export async function getHolidays(year: number) {
    const response = await apiClient.get<PublicHoliday[]>(`/holidays/${year}`)
    return response.data
}

// Editing the calendar — System Administrator only.

export async function getManagedHolidays(year: number) {
    const response = await apiClient.get<ManagedHoliday[]>(`/holidays/manage/${year}`)
    return response.data
}

/** `date` is a calendar date, `yyyy-MM-dd`. */
export async function addHoliday(date: string, name: string) {
    const response = await apiClient.post<ManagedHoliday>('/holidays', { date, name })
    return response.data
}

export async function removeHoliday(id: number) {
    await apiClient.delete(`/holidays/${id}`)
}

export async function restoreHoliday(id: number) {
    await apiClient.put(`/holidays/${id}/restore`)
}
