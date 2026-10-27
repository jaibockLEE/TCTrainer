/** What each progress bar last showed (0–100), so one shown again starts there and fills up to its new value. */
export const lastShown = new Map<string, number>()

/** Whether this bar was already full the last time it was shown. */
export const wasFull = (id: string) => (lastShown.get(id) ?? 0) >= 100
