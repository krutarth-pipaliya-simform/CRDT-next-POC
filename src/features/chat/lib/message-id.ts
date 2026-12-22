/**
 * An id for a message about to be sent: 128 random bits in hex. Not
 * `crypto.randomUUID()`, which browsers only offer on HTTPS and localhost.
 */
export function createMessageId(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, "0"),
    ).join("");
}
