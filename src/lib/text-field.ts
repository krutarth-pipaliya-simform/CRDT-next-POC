/** The text a form was sent with under `name`; "" when there is none. */
export function textField(formData: FormData, name: string): string {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
}
