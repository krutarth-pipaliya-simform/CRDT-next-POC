/**
 * Whether a clipboard that holds files is really about its text. Word and Excel
 * add a picture of the copied text. A picture or a file copied on its own can
 * carry text too, but only its address, description or name.
 */
export function hasPastedText(clipboard: DataTransfer): boolean {
    const text = clipboard.getData("text/plain").trim();
    if (!text) return false;

    const html = clipboard.getData("text/html");
    if (html) {
        const { body } = new DOMParser().parseFromString(html, "text/html");
        if (body.querySelector("img") && !body.textContent.trim()) return false;
    }

    const names = Array.from(clipboard.files, (file) => file.name);
    return !text
        .split(/\r?\n/)
        .every((line) => names.some((name) => line.trim().endsWith(name)));
}
