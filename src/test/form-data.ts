/** A `FormData` with these fields, for calling a form action. */
export function formData(values: Record<string, string>): FormData {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.set(key, value);
    return data;
}
