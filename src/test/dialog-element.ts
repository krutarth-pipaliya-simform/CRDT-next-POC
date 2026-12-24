/**
 * jsdom has `<dialog>` but not its modal methods. Call once per file:
 * `beforeAll(mockDialogElement)`.
 */
export function mockDialogElement(): void {
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
        this.dispatchEvent(new Event("close"));
    };
}
