import type { Page } from '@playwright/test'

export function locationField(page: Page, name: string) {
  return page.getByRole('combobox', { name, exact: true })
}

export async function chooseLocation(page: Page, name: string, query: string, label: string) {
  await locationField(page, name).fill(query)
  await page.getByRole('listbox', { name: `${name} matches` }).getByRole('option', { name: label, exact: true }).click()
}
